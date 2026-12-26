import { createHash } from "node:crypto";
import { Address, Asset, Keypair, Networks, Operation, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import type { SorobanContractAdapter } from "./soroban.js";
import type { ContractSource } from "./types.js";

/** Practice payees whose keys come from public seeds, so every workspace has someone it can pay. */
const TEST_PAYEES = [["Dev Freelance", 2], ["Pixel Hub", 3], ["Cloud Stack", 4]] as const;

export interface TestPayee { name: string; address: string }

export interface WorkspaceBuilder {
  readonly asset: { code: string; issuer: string; contractId: string; decimals: number };
  readonly testPayees: TestPayee[];
  /** Always the same contract for the same organization, so a setup that stopped halfway can continue. */
  contractIdFor(organizationId: string): string;
  /** Returns the ledger to start reading the contract's events from. Safe to run again. */
  build(organizationId: string, manager: string): Promise<number>;
  addTestMoney(contractId: string, amount: bigint): Promise<string>;
}

/**
 * Gives an organization its own treasury contract on Stellar Testnet. The visitor's wallet becomes
 * its manager, and from then on the server's key cannot approve, change budgets or take that role back.
 * The money is a test coin issued by the server's own wallet.
 */
export class TestnetWorkspaceBuilder implements WorkspaceBuilder {
  readonly asset;
  readonly testPayees = TEST_PAYEES.map(([name, seed]) => ({ name, address: payeeKey(seed).publicKey() }));
  private readonly coin: Asset;
  private wasmHash: Promise<string> | null = null;

  constructor(
    private readonly contracts: ContractSource<SorobanContractAdapter>,
    private readonly signer: string,
    private readonly mainContractId: string,
    private readonly latestWasmHash: string | null,
  ) {
    this.coin = new Asset("USDC", signer);
    this.asset = { code: "USDC", issuer: signer, contractId: this.coin.contractId(Networks.TESTNET), decimals: 7 };
  }

  contractIdFor(organizationId: string): string {
    const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(Networks.TESTNET)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({
        address: new Address(this.signer).toScAddress(), salt: this.salt(organizationId),
      })),
    }));
    return StrKey.encodeContract(hash(preimage.toXDR()));
  }

  async build(organizationId: string, manager: string): Promise<number> {
    const [wasmHash] = await Promise.all([this.currentCode(), this.prepareCoin()]);
    const contract = this.contract(this.contractIdFor(organizationId));
    if (!await contract.exists()) {
      await contract.run("deploy", Operation.createCustomContract({
        address: new Address(this.signer), wasmHash: Buffer.from(wasmHash, "hex"), salt: this.salt(organizationId),
      }));
    }
    return contract.setUp(manager, this.asset.contractId);
  }

  async addTestMoney(contractId: string, amount: bigint): Promise<string> {
    return (await this.contract(contractId).deposit(amount)).transactionHash;
  }

  private salt(organizationId: string): Buffer {
    return createHash("sha256").update(`asgard-workspace:${organizationId}`).digest();
  }

  private contract(contractId: string): SorobanContractAdapter {
    const contract = this.contracts(contractId);
    if (!contract) throw new Error("The server has no Stellar key");
    return contract;
  }

  /** New workspaces run the same code as the main contract. */
  private async currentCode(): Promise<string> {
    if (this.latestWasmHash) return this.latestWasmHash;
    this.wasmHash ??= this.contract(this.mainContractId).codeHash();
    return this.wasmHash.catch((error: unknown) => {
      this.wasmHash = null;
      throw error;
    });
  }

  /** The coin's contract and the practice payees are shared, so usually there is nothing left to do. */
  private async prepareCoin(): Promise<void> {
    const coin = this.contract(this.asset.contractId);
    if (!await coin.exists()) await coin.run("create coin", Operation.createStellarAssetContract({ asset: this.coin }));
    const missing: Keypair[] = [];
    for (const [, seed] of TEST_PAYEES) {
      const key = payeeKey(seed);
      if (!await coin.holdsCoin(key.publicKey())) missing.push(key);
    }
    if (!missing.length) return;
    for (const key of missing) await coin.fundedAccount(key.publicKey());
    await coin.run("prepare payees", missing.map((key) => Operation.changeTrust({ asset: this.coin, source: key.publicKey() })), missing);
  }
}

function payeeKey(seed: number): Keypair {
  return Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(seed));
}
