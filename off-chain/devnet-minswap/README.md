# Minswap V2 on the local Yaci network

Run from off-chain with the existing local devnet and dependencies available.

```sh
node_modules/.bin/tsx devnet-minswap/verify.ts
node_modules/.bin/tsx devnet-minswap/local.ts
```

The verifier downloads the pinned [Minswap V2 blueprint and preprod parameters](https://github.com/minswap/minswap-dex-v2/tree/c3293ad435792ba502f5a2b1691c6736e5f167e6). It checks the Git objects, applies the parameters and compares all six scripts and their hashes with the preprod originals.

The second command targets only the loopback Yaci provider. It uses an isolated faucet wallet and seed, publishes the reference scripts and creates the factory and global setting. A repeat run reads the existing state. Keep the wallet and progress records in the ignored web/.data directory private. Never copy a wallet or a signed deployment plan into an image. Keep this directory paired with the same ledger when restoring a backup.

The token page reads the local devnet-minswap.json manifest. Approve the pair's script destinations and LP deposit with the project signers before creating a pool. One payment funds both reserves and locks the LP tokens for the project. A pool does not run a batcher or guarantee swap execution.
