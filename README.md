# Pay a Stoa agent service gaslessly with USDG

Entry for the Nomad × Stoa bounty: **"Pay a Stoa agent service gaslessly with USDG"**
(40 USDG to each of 5 winners, closes 10 Dec 2026, https://www.thenomad.website/bounties/pay-a-stoa-agent-service-gaslessly-with--8whb)

## What it does

A small Node script that buys one call of Stoa's example agent service
("Stoa trade brief", $0.01) on **Robinhood Chain (chain 4663)** and pays in
USDG with an **EIP-3009 `TransferWithAuthorization` signature (x402)**, so the
payer needs no ETH for gas:

1. Calls the service endpoint and reads the HTTP 402 payment requirement.
2. The payer signs the USDG `TransferWithAuthorization` (EIP-712).
   The signature is verified locally to recover the payer address.
3. A relayer submits `USDG.transferWithAuthorization(...)` on-chain and
   pays the gas. Stoa never submits it or holds funds.
4. Calls the service again with `X-Stoa-Pay: stoa3009:<service>:<pay id>:<block>:<payer>`
   and saves the service result.

## Run it

```bash
npm install
node pay-gasless.mjs            # dry run: signs, verifies, sends nothing
```

Real payment (needs a payer wallet with ≥ $0.01 USDG on Robinhood Chain,
and a relayer wallet with a little ETH on Robinhood Chain for gas):

```bash
SEND=1 PAYER_PRIVATE_KEY=0x... RELAYER_PRIVATE_KEY=0x... node pay-gasless.mjs
```

It prints the payment tx hash, waits for confirmation, calls the service,
and saves `result.json` (tx hash, block, payer, header, service result).

## Files

- `pay-gasless.mjs` — the whole flow, ~150 lines
- `dry-run.json` — output of the last dry run (signature + header, no payment)
- `result.json` — written only after a real paid call

## Safety

No private key is ever committed. Keys come only from environment variables.
`.env` is gitignored. The dry run uses a throwaway random wallet.

## Status

- [x] 402 flow verified live against the Stoa example service
- [x] EIP-712 signature verified (recovered signer == payer)
- [ ] Real $0.01 USDG payment on Robinhood Chain (needs a funded payer wallet)
- [ ] Hand in to Nomad (public repo + tx hash + service result)
