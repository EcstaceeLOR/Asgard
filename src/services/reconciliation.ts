import type { Pool, PoolClient } from "pg";
import { scValToNative } from "@stellar/stellar-sdk";
import { Server as RpcServer } from "@stellar/stellar-sdk/rpc";

interface CursorRow {
  contract_id: string;
  next_ledger: string;
  event_cursor: string | null;
}

// soroban-sdk publishes #[contractevent] structs under their snake_case name.
const knownEventNames = new Set([
  "reservation_created",
  "reservation_approved",
  "reservation_rejected",
  "reservation_released",
  "reservation_expired",
  "reservation_failed",
  "settlement_confirmed",
]);

/** The RPC scans at most 10,000 ledgers per request; longer gaps are caught up over several runs. */
const MAX_LEDGERS_PER_RUN = 9_000;

function jsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "bigint") return item.toString();
    if (item instanceof Uint8Array) return Buffer.from(item).toString("hex");
    return item;
  }));
}

function native(value: unknown): unknown {
  try {
    return scValToNative(value as Parameters<typeof scValToNative>[0]);
  } catch {
    return value;
  }
}

export interface ReconciliationResult {
  contractId: string;
  scannedFrom: number;
  scannedTo: number;
  eventsSeen: number;
  eventsInserted: number;
}

export class ReconciliationWorker {
  constructor(
    private readonly pool: Pool,
    private readonly rpc: RpcServer,
    private readonly contractId: string,
  ) {}

  async runOnce(): Promise<ReconciliationResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const cursor = await this.getCursor(client);
      const treasuryId = await this.getTreasuryId(client);
      const latest = await this.rpc.getLatestLedger();
      // Ledgers older than the RPC's retention window cannot be requested.
      const oldest = (await this.rpc.getHealth()).oldestLedger;
      const scannedFrom = Math.max(Number(cursor.next_ledger), oldest + 20);
      const scannedTo = Math.min(latest.sequence, scannedFrom + MAX_LEDGERS_PER_RUN);
      if (scannedFrom > scannedTo) {
        await client.query("COMMIT");
        return { contractId: this.contractId, scannedFrom, scannedTo, eventsSeen: 0, eventsInserted: 0 };
      }
      let response = await this.rpc.getEvents({
        filters: [{ type: "contract", contractIds: [this.contractId] }],
        startLedger: scannedFrom,
        endLedger: scannedTo,
        limit: 100,
      });
      let eventsInserted = 0;
      let eventsSeen = 0;
      while (true) {
        eventsSeen += response.events.length;
        for (const event of response.events) {
          const payload = jsonSafe({
            id: event.id,
            type: event.type,
            ledger: event.ledger,
            transactionIndex: event.transactionIndex,
            operationIndex: event.operationIndex,
            topics: event.topic.map(native),
            value: native(event.value),
          });
          const inserted = await client.query(`
            INSERT INTO soroban_events (
              treasury_id, contract_id, event_id, event_type, transaction_hash, ledger, payload
            ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
            ON CONFLICT (contract_id, event_id) DO NOTHING
          `, [treasuryId, this.contractId, event.id, event.type, event.txHash, event.ledger, JSON.stringify(payload)]);
          eventsInserted += inserted.rowCount ?? 0;
          await this.applyEvent(client, event.txHash, event.ledger, payload);
        }
        if (response.events.length < 100) break;
        response = await this.rpc.getEvents({
          filters: [{ type: "contract", contractIds: [this.contractId] }],
          cursor: response.cursor,
          limit: 100,
        });
      }
      await client.query(`
        INSERT INTO reconciliation_cursors (contract_id, next_ledger, event_cursor)
        VALUES ($1, $2, $3)
        ON CONFLICT (contract_id) DO UPDATE SET
          next_ledger = EXCLUDED.next_ledger,
          event_cursor = EXCLUDED.event_cursor,
          updated_at = now()
      `, [this.contractId, scannedTo + 1, response.cursor]);
      await client.query("COMMIT");
      return {
        contractId: this.contractId,
        scannedFrom,
        scannedTo,
        eventsSeen,
        eventsInserted,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async getCursor(client: PoolClient): Promise<CursorRow> {
    const result = await client.query<CursorRow>(
      "SELECT contract_id, next_ledger::text, event_cursor FROM reconciliation_cursors WHERE contract_id = $1",
      [this.contractId],
    );
    const existing = result.rows[0];
    if (existing) return existing;
    const created = await client.query<CursorRow>(`
      INSERT INTO reconciliation_cursors (contract_id, next_ledger)
      VALUES ($1, 1)
      RETURNING contract_id, next_ledger::text, event_cursor
    `, [this.contractId]);
    if (!created.rows[0]) throw new Error("Could not initialize reconciliation cursor");
    return created.rows[0];
  }

  private async getTreasuryId(client: PoolClient): Promise<string> {
    const result = await client.query<{ id: string }>(
      "SELECT id FROM treasury_accounts WHERE soroban_contract_id = $1 AND status = 'active' LIMIT 1",
      [this.contractId],
    );
    const treasury = result.rows[0];
    if (!treasury) throw new Error(`No active treasury is registered for Soroban contract ${this.contractId}`);
    return treasury.id;
  }

  private async applyEvent(client: PoolClient, transactionHash: string, ledger: number, payload: unknown): Promise<void> {
    const json = payload as { topics?: unknown[]; value?: unknown };
    const topics = Array.isArray(json.topics) ? json.topics : [];
    const requestId = topics.find((topic) => typeof topic === "string" && /^[0-9a-f]{64}$/i.test(topic));
    if (typeof requestId !== "string") return;
    const eventName = topics.find((topic) => typeof topic === "string" && knownEventNames.has(topic));
    const reservation = await client.query<{ payment_request_id: string }>(
      "SELECT payment_request_id FROM reservations WHERE soroban_reservation_id = $1",
      [requestId],
    );
    const paymentRequestId = reservation.rows[0]?.payment_request_id;
    if (!paymentRequestId) return;

    if (eventName === "settlement_confirmed") {
      await client.query(`
        UPDATE settlements
        SET status = 'confirmed', stellar_transaction_hash = $2, stellar_ledger = $3,
          confirmed_at = COALESCE(confirmed_at, now()), updated_at = now()
        WHERE payment_request_id = $1 AND status <> 'confirmed'
      `, [paymentRequestId, transactionHash, ledger]);
      await client.query("UPDATE payment_requests SET status = 'settled' WHERE id = $1 AND status <> 'settled'", [paymentRequestId]);
      await client.query("UPDATE reservations SET status = 'consumed' WHERE payment_request_id = $1", [paymentRequestId]);
    } else if (eventName === "reservation_expired") {
      await client.query("UPDATE reservations SET status = 'expired', released_at = COALESCE(released_at, now()), release_reason = 'expired' WHERE payment_request_id = $1 AND status = 'reserved'", [paymentRequestId]);
      await client.query("UPDATE payment_requests SET status = 'expired' WHERE id = $1 AND status IN ('pending_approval', 'approved', 'reserved', 'settling')", [paymentRequestId]);
      await client.query(`
        UPDATE settlements
        SET status = 'failed', failure_code = 'RESERVATION_EXPIRED',
          failure_message = 'Soroban reservation expired before settlement',
          failure_retryable = false, updated_at = now()
        WHERE payment_request_id = $1 AND status IN ('pending', 'submitted')
      `, [paymentRequestId]);
    } else if (eventName === "reservation_released") {
      // The contract also emits this alongside rejected, expired and failed, which are handled by
      // their own events. Only a cancellation is described by the release alone.
      const value = json.value as { reason?: unknown } | null | undefined;
      if (value?.reason !== "cancelled") return;
      await client.query("UPDATE reservations SET status = 'released', released_at = COALESCE(released_at, now()), release_reason = 'cancelled' WHERE payment_request_id = $1 AND status = 'reserved'", [paymentRequestId]);
      await client.query("UPDATE payment_requests SET status = 'cancelled' WHERE id = $1 AND status IN ('pending_approval', 'approved', 'reserved')", [paymentRequestId]);
    } else if (eventName === "reservation_rejected" || eventName === "reservation_failed") {
      const reason = eventName === "reservation_rejected" ? "RESERVATION_REJECTED" : "RESERVATION_FAILED";
      await client.query("UPDATE reservations SET status = 'failed', released_at = COALESCE(released_at, now()), release_reason = $2 WHERE payment_request_id = $1 AND status = 'reserved'", [paymentRequestId, reason]);
      await client.query("UPDATE payment_requests SET status = 'failed' WHERE id = $1 AND status IN ('reserved', 'settling')", [paymentRequestId]);
      await client.query(`
        UPDATE settlements
        SET status = 'failed', failure_code = $2,
          failure_message = 'Soroban reservation was released before settlement',
          failure_retryable = false, updated_at = now()
        WHERE payment_request_id = $1 AND status IN ('pending', 'submitted')
      `, [paymentRequestId, reason]);
    }
  }
}

/** How many workspaces besides the main one are checked each time, longest unchecked first. */
const WORKSPACES_PER_RUN = 5;

export async function reconcileWorkspaces(pool: Pool, rpcUrl: string, mainContractId: string): Promise<void> {
  const others = await pool.query<{ id: string }>(`
    SELECT t.soroban_contract_id AS id FROM treasury_accounts t
    LEFT JOIN reconciliation_cursors c ON c.contract_id = t.soroban_contract_id
    WHERE t.status = 'active' AND t.soroban_contract_id IS NOT NULL AND t.soroban_contract_id <> $1
    ORDER BY c.updated_at NULLS FIRST LIMIT $2
  `, [mainContractId, WORKSPACES_PER_RUN]);
  const failures: unknown[] = [];
  // One workspace that cannot be read must not stop the rest.
  for (const id of [mainContractId, ...others.rows.map((row) => row.id)]) {
    await createReconciliationWorker(pool, rpcUrl, id).runOnce().catch((error: unknown) => failures.push(error));
  }
  if (failures.length) throw failures[0];
}

export function createReconciliationWorker(
  pool: Pool,
  rpcUrl: string,
  contractId: string,
): ReconciliationWorker {
  return new ReconciliationWorker(pool, new RpcServer(rpcUrl), contractId);
}
