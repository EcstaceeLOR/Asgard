import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import type { StellarNetwork } from "../domain/types.js";
import { formatDecimalAmount } from "../domain/money.js";
import { StellarExecutionError, type ClassicPaymentAdapter, type ClassicPaymentInput, type StellarTransactionEvidence } from "./types.js";

export class HorizonPaymentAdapter implements ClassicPaymentAdapter {
  private readonly signer: Keypair;
  private readonly server: Horizon.Server;
  private readonly networkPassphrase: string;

  constructor(
    horizonUrl: string,
    signerSecret: string,
    private readonly assetCode: string,
    private readonly assetIssuer: string,
    private readonly assetDecimals: number,
    network: StellarNetwork,
  ) {
    this.signer = Keypair.fromSecret(signerSecret);
    this.server = new Horizon.Server(horizonUrl);
    this.networkPassphrase = network === "testnet" ? Networks.TESTNET : Networks.PUBLIC;
  }

  async sendPayment(input: ClassicPaymentInput): Promise<StellarTransactionEvidence> {
    try {
      const account = await this.server.loadAccount(this.signer.publicKey());
      const transaction = new TransactionBuilder(account, {
        fee: String(await this.server.fetchBaseFee()),
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(Operation.payment({
          destination: input.destination,
          asset: new Asset(this.assetCode, this.assetIssuer),
          amount: formatDecimalAmount(input.amount, this.assetDecimals),
        }))
        .setTimeout(60)
        .build();
      transaction.sign(this.signer);
      const submitted = await this.server.submitTransaction(transaction);
      const hash = submitted.hash;
      return {
        transactionHash: hash,
        ledger: submitted.ledger,
        explorerUrl: `https://stellar.expert/explorer/${this.networkPassphrase === Networks.TESTNET ? "testnet" : "public"}/tx/${hash}`,
        events: [],
      };
    } catch (error) {
      throw new StellarExecutionError(
        `Stellar payment could not be submitted: ${error instanceof Error ? error.message : String(error)}`,
        "HORIZON_PAYMENT_FAILED",
        false,
      );
    }
  }
}
