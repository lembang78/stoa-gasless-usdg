// Pay a Stoa agent service gaslessly with USDG (EIP-3009 / x402)
// Nomad bounty: "Pay a Stoa agent service gaslessly with USDG"
// Robinhood Chain (chain 4663), service: Stoa trade brief (example), $0.01/call.
//
// Flow (from https://stoadex.com/docs/agent-services):
//   1. Call the service endpoint -> HTTP 402 with an x402 payment requirement.
//   2. Payer signs USDG TransferWithAuthorization (EIP-712, no on-chain tx by payer).
//   3. A relayer submits transferWithAuthorization() and pays the gas.
//      The payer holds no ETH and pays no gas.
//   4. Call the service again with X-Stoa-Pay: stoa3009:<service>:<pay id>:<block>:<payer>
//   5. The seller verifies the payment on-chain and serves the call once.
//
// Dry run by default: signs and prints everything, sends nothing.
// Set SEND=1 to actually submit the payment on-chain (needs RELAYER_PRIVATE_KEY
// with a little ETH on Robinhood Chain for gas, and PAYER with >= $0.01 USDG).
//
// NEVER commit a real private key. Use env vars or a local .env (gitignored).
// Usage:
//   node pay-gasless.mjs                 # dry run, throwaway test key
//   PAYER_PRIVATE_KEY=0x... node pay-gasless.mjs
//   SEND=1 PAYER_PRIVATE_KEY=0x... RELAYER_PRIVATE_KEY=0x... node pay-gasless.mjs

import { ethers } from "ethers";
import fs from "node:fs";

const RPC_URL = process.env.RPC_URL || "https://robinhood-rpc.publicnode.com";
const SERVICE_ID = process.env.SERVICE_ID || "ed1bd215";
// Token the brief is about: USDG on Robinhood Chain by default.
const TOKEN = process.env.TOKEN || "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const SEND = process.env.SEND === "1";

const USDG_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
];

const payer = process.env.PAYER_PRIVATE_KEY
  ? new ethers.Wallet(process.env.PAYER_PRIVATE_KEY)
  : ethers.Wallet.createRandom();
const provider = new ethers.JsonRpcProvider(RPC_URL);

console.log("payer:", payer.address);
console.log("service:", SERVICE_ID, "| token:", TOKEN, "| SEND:", SEND);

// 1. Call the service -> expect HTTP 402 with the x402 requirement.
const endpoint = `https://stoadex.com/api/v1/services/example/brief?token=${TOKEN}`;
const res = await fetch(endpoint);
console.log("service call status:", res.status);
const body = await res.json();
if (res.status !== 402 || !body.accepts?.length) {
  console.log("unexpected response:", JSON.stringify(body).slice(0, 500));
  process.exit(1);
}
const x402 = body.accepts[0];
console.log("price:", body.price, "| payTo:", x402.payTo, "| nonce:", x402.nonce);

// 2. Sign the EIP-3009 TransferWithAuthorization (EIP-712).
const validBefore = Math.floor(Date.now() / 1000) + 3600; // at most 1h ahead
const message = {
  from: payer.address,
  to: x402.payTo,
  value: BigInt(x402.maxAmountRequired),
  validAfter: 0n,
  validBefore: BigInt(validBefore),
  nonce: x402.nonce,
};
const types = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};
const signature = await payer.signTypedData(x402.sign.domain, types, message);
const { v, r, s } = ethers.Signature.from(signature);
// Verify the signature recovers the payer (proves the signing is correct).
const recovered = ethers.verifyTypedData(x402.sign.domain, types, message, signature);
console.log("signature:", signature);
console.log("recovered signer:", recovered, "| matches payer:", recovered.toLowerCase() === payer.address.toLowerCase());
if (recovered.toLowerCase() !== payer.address.toLowerCase()) process.exit(1);

const header = x402.header["X-Stoa-Pay"].replace("<payer address>", payer.address);
console.log("X-Stoa-Pay header:", header);

if (!SEND) {
  console.log("DRY RUN: signed only, nothing submitted. Set SEND=1 to pay on-chain.");
  fs.writeFileSync("dry-run.json", JSON.stringify({ payer: payer.address, x402, message: { ...message, value: message.value.toString(), validAfter: "0", validBefore: String(validBefore) }, signature, header }, null, 2));
  process.exit(0);
}

// 3. Real payment: check balances, then the relayer submits the authorization.
const usdg = new ethers.Contract(USDG, USDG_ABI, provider);
const bal = await usdg.balanceOf(payer.address);
console.log("payer USDG balance:", ethers.formatUnits(bal, 6));
if (bal < message.value) throw new Error("payer has too little USDG for this call");
if (!process.env.RELAYER_PRIVATE_KEY) throw new Error("SEND=1 needs RELAYER_PRIVATE_KEY (pays the gas)");
const relayer = new ethers.Wallet(process.env.RELAYER_PRIVATE_KEY, provider);
console.log("relayer:", relayer.address, "| ETH:", ethers.formatEther(await provider.getBalance(relayer.address)));
const tx = await usdg.connect(relayer).transferWithAuthorization(
  message.from, message.to, message.value, message.validAfter, message.validBefore, message.nonce, v, r, s
);
console.log("submitted tx:", tx.hash);
const receipt = await tx.wait();
console.log("confirmed in block:", receipt.blockNumber, "| status:", receipt.status);
if (receipt.status !== 1) throw new Error("payment tx failed on-chain");

// 4. Call the service again with the payment header and save the result.
const paid = await fetch(endpoint, { headers: { "X-Stoa-Pay": header } });
const result = await paid.json();
console.log("service result status:", paid.status);
console.log(JSON.stringify(result, null, 2).slice(0, 2000));
fs.writeFileSync("result.json", JSON.stringify({ txHash: tx.hash, blockNumber: receipt.blockNumber, payer: payer.address, header, result }, null, 2));
console.log("saved result.json | tx:", tx.hash);
