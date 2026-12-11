// The off-chain package, loaded by Node itself rather than bundled. It is a symlink to ../off-chain
// with its own dependencies, one of which (LevelDB, under the Merkle-trie library) finds its native
// binary from its own folder: bundled, that folder is gone. Loaded this way, the app runs the
// package exactly as its CLI and tests do.

import "server-only";

type Main = typeof import("yakusoku-off-chain");
type Server = typeof import("yakusoku-off-chain/server");

let main: Promise<Main> | null = null;
let server: Promise<Server> | null = null;

export function offchain(): Promise<Main> {
  main ??= import(/* turbopackIgnore: true */ /* webpackIgnore: true */ "yakusoku-off-chain") as Promise<Main>;
  return main;
}

export function offchainServer(): Promise<Server> {
  server ??= import(/* turbopackIgnore: true */ /* webpackIgnore: true */ "yakusoku-off-chain/server") as Promise<Server>;
  return server;
}
