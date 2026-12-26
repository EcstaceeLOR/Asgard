import { StrKey } from "@stellar/stellar-sdk";
import { Server as RpcServer } from "@stellar/stellar-sdk/rpc";
import type { StellarNetwork } from "../domain/types.js";
import { SignerQueue, SorobanContractAdapter } from "./soroban.js";
import type { ContractSource } from "./types.js";

/** Every organization has its own contract, but the server signs for all of them with one key. */
export function createContractSource(
  rpcUrl: string, signerSecret: string | undefined, network: StellarNetwork, latestWasmHash: string | null = null,
): ContractSource<SorobanContractAdapter> {
  if (!signerSecret) return () => null;
  const rpc = new RpcServer(rpcUrl);
  const queue = new SignerQueue();
  const known = new Map<string, SorobanContractAdapter>();
  return (contractId) => {
    if (!contractId || !StrKey.isValidContract(contractId)) return null;
    let adapter = known.get(contractId);
    if (!adapter) {
      adapter = new SorobanContractAdapter(rpc, contractId, signerSecret, network, undefined, latestWasmHash, queue);
      known.set(contractId, adapter);
    }
    return adapter;
  };
}
