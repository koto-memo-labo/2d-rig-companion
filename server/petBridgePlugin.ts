import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { Plugin, ViteDevServer } from 'vite';
import { WebSocketServer } from 'ws';
import type { PetCommandAction } from '../src/types/petBridge.ts';
import { resolveElectronBinary } from './electronResolver.ts';
import {
  createPetBridgeCore,
  isLocalHostHeader,
  isPetWsUpgradePath,
  type PetProcessLauncher,
} from './petBridgeCore.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FALLBACK_PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveProjectRoot(server: ViteDevServer): string {
  const configuredRoot = server.config.root;
  if (configuredRoot && existsSync(path.join(configuredRoot, 'electron', 'pet-main.cjs'))) {
    return configuredRoot;
  }
  return FALLBACK_PROJECT_ROOT;
}

function resolveDevOrigin(server: ViteDevServer, hostHeader?: string): string {
  const addr = server.httpServer?.address() as AddressInfo | string | null | undefined;
  const port = typeof addr === 'object' && addr ? addr.port : server.config.server.port ?? 5173;
  if (hostHeader && isLocalHostHeader(hostHeader)) {
    return `http://${hostHeader}`;
  }
  return `http://127.0.0.1:${port}`;
}

export function petBridgePlugin(): Plugin {
  return {
    name: '2d-rig-companion-pet-bridge',
    apply: 'serve',
    configureServer(server) {
      const projectRoot = resolveProjectRoot(server);
      const electronEntry = path.join(projectRoot, 'electron', 'pet-main.cjs');
      let child: ChildProcess | null = null;
      let closingPromise: Promise<void> | null = null;
      let coreRef: ReturnType<typeof createPetBridgeCore> | null = null;

      const sendIpcCommand = (payload: Record<string, unknown>) => {
        if (!child || !child.connected) return;
        try {
          child.send(payload);
        } catch {
          // Ignore broken IPC channel when process is already exiting
        }
      };

      const launcher: PetProcessLauncher = {
        isElectronAvailable() {
          return resolveElectronBinary({ projectRoot }).ok;
        },
        isRunning() {
          return child !== null && child.exitCode === null && !child.killed;
        },
        async open(devOrigin: string, characterId?: string) {
          if (closingPromise) {
            await closingPromise;
          }
          const resolved = resolveElectronBinary({ projectRoot });
          if (!resolved.ok) {
            server.config.logger.warn(`[pet-electron] ${resolved.reason}`);
            throw new Error(resolved.reason);
          }
          if (!existsSync(electronEntry)) {
            const msg = `ELECTRON_LAUNCH_FAILED: Missing Electron entry script at ${electronEntry}`;
            server.config.logger.warn(`[pet-electron] ${msg}`);
            throw new Error(msg);
          }
          if (launcher.isRunning()) {
            sendIpcCommand({ type: 'show' });
            return;
          }

          const normalizedCharId = typeof characterId === 'string' ? characterId.trim() : '';
          const petUrl = new URL('/', devOrigin);
          petUrl.searchParams.set('mode', 'pet');
          if (normalizedCharId) {
            petUrl.searchParams.set('character', normalizedCharId);
          }

          const env = { ...process.env };
          delete env.ELECTRON_RUN_AS_NODE;

          const spawnArgs = [
            electronEntry,
            `--url=${petUrl.toString()}`,
            `--origin=${devOrigin}`,
          ];
          if (normalizedCharId) {
            spawnArgs.push(`--character=${normalizedCharId}`);
          }

          const proc = spawn(resolved.binaryPath, spawnArgs, {
            cwd: projectRoot,
            env,
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
            windowsHide: false,
          });

          child = proc;
          const stderrLines: string[] = [];

          proc.stderr?.on('data', (chunk: Buffer) => {
            const text = chunk.toString('utf8').trim();
            if (!text) return;
            if (stderrLines.length < 12) {
              stderrLines.push(text);
            }
            if (!text.includes('Passthrough is not supported')) {
              server.config.logger.warn(`[pet-electron] ${text}`);
            }
          });

          await new Promise<void>((resolve, reject) => {
            let settled = false;
            const settleResolve = () => {
              if (settled) return;
              settled = true;
              clearTimeout(readyTimer);
              proc.off('message', onReadyMessage);
              resolve();
            };
            const settleReject = (err: Error) => {
              if (settled) return;
              settled = true;
              clearTimeout(readyTimer);
              proc.off('message', onReadyMessage);
              reject(err);
            };
            const onReadyMessage = (msg: unknown) => {
              if (
                msg &&
                typeof msg === 'object' &&
                (msg as { type?: unknown }).type === 'pet-ready'
              ) {
                settleResolve();
              }
            };

            const readyTimer = setTimeout(() => {
              settleResolve();
            }, 900);
            readyTimer.unref?.();

            proc.on('message', onReadyMessage);

            proc.on('error', (err) => {
              server.config.logger.warn(`[pet-electron] spawn error: ${err.message}`);
              if (child === proc) {
                child = null;
              }
              coreRef?.notifyProcessExited();
              settleReject(new Error(`ELECTRON_LAUNCH_FAILED: ${err.message}`));
            });

            proc.once('exit', (code, signal) => {
              if (child === proc) {
                child = null;
              }
              coreRef?.notifyProcessExited();
              if (!settled && (code !== 0 || signal !== null)) {
                const detail = stderrLines.join(' | ');
                settleReject(
                  new Error(
                    `ELECTRON_LAUNCH_FAILED: Electron exited immediately (code=${code ?? 'null'}, signal=${signal ?? 'none'})${detail ? `: ${detail}` : ''}`
                  )
                );
              } else {
                settleResolve();
              }
            });
          });
        },
        async close() {
          const proc = child;
          if (!proc || proc.exitCode !== null) {
            child = null;
            return;
          }
          if (closingPromise) return closingPromise;

          closingPromise = new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              if (child === proc) child = null;
              closingPromise = null;
              resolve();
            };

            proc.once('exit', finish);
            sendIpcCommand({ type: 'quit' });

            const timer = setTimeout(() => {
              if (!settled && proc.exitCode === null) {
                try {
                  proc.kill();
                } catch {
                  // ignore
                }
                finish();
              }
            }, 1500);
            timer.unref?.();
          });

          return closingPromise;
        },
        sendCommand(action: PetCommandAction) {
          if (action === 'show') {
            sendIpcCommand({ type: 'show' });
          } else if (action === 'quit') {
            sendIpcCommand({ type: 'quit' });
          } else {
            sendIpcCommand({ type: 'command', action });
          }
        },
      };

      const core = createPetBridgeCore(launcher);
      coreRef = core;

      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || '';
        if (!rawUrl.startsWith('/api/pet/')) {
          next();
          return;
        }
        const devOrigin = resolveDevOrigin(server, req.headers.host);
        void core
          .handleHttpRequest(req, res, devOrigin)
          .then((handled) => {
            if (!handled) next();
          })
          .catch((err) => next(err));
      });

      const wss = new WebSocketServer({ noServer: true });
      server.httpServer?.on('upgrade', (req, socket, head) => {
        if (!isPetWsUpgradePath(req.url)) {
          return;
        }
        if (!isLocalHostHeader(req.headers.host)) {
          socket.destroy();
          return;
        }
        const parsed = new URL(req.url || '/pet-ws', 'http://localhost');
        const roleParam = parsed.searchParams.get('role');
        const role = roleParam === 'pet' ? 'pet' : 'studio';
        wss.handleUpgrade(req, socket, head, (ws) => {
          core.handleWsConnection(ws, role);
        });
      });

      server.httpServer?.once('close', () => {
        wss.close();
        void core.dispose();
      });
    },
  };
}
