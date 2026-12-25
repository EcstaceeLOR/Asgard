#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short, token,
    Address, BytesN, Env, Symbol, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InvalidAmount = 4,
    InvalidReserveFloor = 5,
    InvalidPaymentLimit = 6,
    AllocationNotFound = 7,
    AllocationInactive = 8,
    RecipientNotApproved = 9,
    RecipientNotAllowed = 10,
    CategoryNotAllowed = 11,
    PaymentExceedsLimit = 12,
    InsufficientAvailableFunds = 13,
    RequestAlreadyExists = 14,
    ReservationNotFound = 15,
    InvalidReservationState = 16,
    PaymentExpired = 17,
    PaymentNotExpired = 18,
    MissingExpiry = 19,
    InvalidExpiry = 20,
    ContractNotFunded = 21,
    MandateNotFound = 22,
    MandateExpired = 23,
    MandateExceeded = 24,
    InvalidMandate = 25,
    BudgetNumberTaken = 26,
    NotEnoughUnassigned = 27,
    BudgetHasHeldMoney = 28,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Allocation {
    pub id: u32,
    pub name: Symbol,
    pub limit: i128,
    pub protected_reserve_floor: i128,
    pub reserved: i128,
    pub spent: i128,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub max_single_payment: i128,
}

/// Spending authority the financial manager signs for the payment agent, one per allocation.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mandate {
    pub agent: Address,
    pub max_payment: i128,
    pub total_limit: i128,
    pub spent: i128,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ReservationStatus {
    Pending,
    Approved,
    Settled,
    Rejected,
    Released,
    Expired,
    Failed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reservation {
    pub request_id: BytesN<32>,
    pub allocation_id: u32,
    pub requester: Address,
    pub recipient: Address,
    pub amount: i128,
    pub category: Symbol,
    pub created_at: u64,
    pub expires_at: u64,
    pub status: ReservationStatus,
    pub settlement_ref: Option<BytesN<32>>,
}

#[contractevent]
pub struct RoleUpdated {
    #[topic]
    pub role: Symbol,
    #[topic]
    pub principal: Address,
    pub enabled: bool,
}

#[contractevent]
pub struct AllocationCreated {
    #[topic]
    pub allocation_id: u32,
    pub name: Symbol,
    pub limit: i128,
    pub protected_reserve_floor: i128,
}

#[contractevent]
pub struct AllocationUpdated {
    #[topic]
    pub allocation_id: u32,
    pub name: Symbol,
    pub limit: i128,
    pub protected_reserve_floor: i128,
    pub active: bool,
}

#[contractevent]
pub struct PolicyUpdated {
    #[topic]
    pub allocation_id: u32,
    pub max_single_payment: i128,
}

#[contractevent]
pub struct RecipientUpdated {
    #[topic]
    pub recipient: Address,
    pub approved: bool,
}

#[contractevent]
pub struct AllocationRecipientUpdated {
    #[topic]
    pub allocation_id: u32,
    #[topic]
    pub recipient: Address,
    pub allowed: bool,
}

#[contractevent]
pub struct AllocationCategoryUpdated {
    #[topic]
    pub allocation_id: u32,
    #[topic]
    pub category: Symbol,
    pub allowed: bool,
}

#[contractevent]
pub struct TreasuryDeposit {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct ReservationCreated {
    #[topic]
    pub request_id: BytesN<32>,
    #[topic]
    pub allocation_id: u32,
    pub amount: i128,
}

#[contractevent]
pub struct ReservationApproved {
    #[topic]
    pub request_id: BytesN<32>,
    #[topic]
    pub approver: Address,
}

#[contractevent]
pub struct ReservationRejected {
    #[topic]
    pub request_id: BytesN<32>,
    #[topic]
    pub approver: Address,
    pub reason: Symbol,
}

#[contractevent]
pub struct ReservationReleased {
    #[topic]
    pub request_id: BytesN<32>,
    pub reason: Symbol,
}

#[contractevent]
pub struct ReservationExpired {
    #[topic]
    pub request_id: BytesN<32>,
}

#[contractevent]
pub struct ReservationFailed {
    #[topic]
    pub request_id: BytesN<32>,
    #[topic]
    pub operator: Address,
    pub reason: Symbol,
}

#[contractevent]
pub struct SettlementConfirmed {
    #[topic]
    pub request_id: BytesN<32>,
    #[topic]
    pub allocation_id: u32,
    pub amount: i128,
    pub settlement_ref: BytesN<32>,
}

#[contractevent]
pub struct ManagerUpdated {
    #[topic]
    pub manager: Address,
}

#[contractevent]
pub struct MandateGranted {
    #[topic]
    pub allocation_id: u32,
    #[topic]
    pub agent: Address,
    pub max_payment: i128,
    pub total_limit: i128,
    pub expires_at: u64,
}

#[contractevent]
pub struct ContractUpgraded {
    pub wasm_hash: BytesN<32>,
}

#[contractevent]
pub struct BackupAmountSet {
    #[topic]
    pub allocation_id: u32,
    pub previous: i128,
    pub amount: i128,
}

#[contractevent]
pub struct BudgetMoneyMoved {
    #[topic]
    pub from: u32,
    #[topic]
    pub to: u32,
    pub amount: i128,
}

#[contractevent]
pub struct MandateRevoked {
    #[topic]
    pub allocation_id: u32,
}

#[contractevent]
pub struct AgentPayment {
    #[topic]
    pub request_id: BytesN<32>,
    #[topic]
    pub agent: Address,
    pub amount: i128,
    pub mandate_spent: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Asset,
    NextAllocationId,
    Allocation(u32),
    Policy(u32),
    Recipient(Address),
    Approver(Address),
    SettlementOperator(Address),
    AllocationRecipient(u32, Address),
    AllocationCategory(u32, Symbol),
    Reservation(BytesN<32>),
    Manager,
    Mandate(u32),
}

#[contract]
pub struct TreasuryContract;

#[contractimpl]
impl TreasuryContract {
    pub fn initialize(env: Env, admin: Address, asset: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Asset, &asset);
        env.storage()
            .instance()
            .set(&DataKey::NextAllocationId, &1u32);
        Ok(())
    }

    pub fn admin(env: Env) -> Result<Address, Error> {
        Self::read_admin(&env)
    }

    pub fn asset(env: Env) -> Result<Address, Error> {
        Self::read_asset(&env)
    }

    /// Names the financial manager. The admin may do this once; afterwards only the
    /// manager can hand the role over, so the admin key can never take it back.
    pub fn set_manager(env: Env, caller: Address, manager: Address) -> Result<(), Error> {
        match Self::read_manager(&env) {
            None => Self::require_admin(&env, &caller)?,
            Some(current) => {
                caller.require_auth();
                if caller != current {
                    return Err(Error::Unauthorized);
                }
            }
        }
        env.storage().instance().set(&DataKey::Manager, &manager);
        ManagerUpdated { manager }.publish(&env);
        Ok(())
    }

    /// Replaces the contract's code and keeps its funds and records. Only the financial manager
    /// can do this, because new code could change every rule in here.
    pub fn upgrade(env: Env, manager: Address, wasm_hash: BytesN<32>) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        env.deployer()
            .update_current_contract_wasm(wasm_hash.clone());
        ContractUpgraded { wasm_hash }.publish(&env);
        Ok(())
    }

    pub fn manager(env: Env) -> Option<Address> {
        Self::read_manager(&env)
    }

    /// Lets `agent` pay from one allocation without a separate approval, within these limits.
    /// Granting again replaces the previous mandate and starts its total from zero.
    pub fn grant_mandate(
        env: Env,
        manager: Address,
        allocation_id: u32,
        agent: Address,
        max_payment: i128,
        total_limit: i128,
        expires_at: u64,
    ) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        Self::read_allocation(&env, allocation_id)?;
        if max_payment <= 0 || total_limit < max_payment {
            return Err(Error::InvalidMandate);
        }
        if expires_at <= env.ledger().timestamp() {
            return Err(Error::InvalidExpiry);
        }
        env.storage().persistent().set(
            &DataKey::Mandate(allocation_id),
            &Mandate {
                agent: agent.clone(),
                max_payment,
                total_limit,
                spent: 0,
                expires_at,
            },
        );
        MandateGranted {
            allocation_id,
            agent,
            max_payment,
            total_limit,
            expires_at,
        }
        .publish(&env);
        Ok(())
    }

    pub fn revoke_mandate(env: Env, manager: Address, allocation_id: u32) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        let key = DataKey::Mandate(allocation_id);
        if !env.storage().persistent().has(&key) {
            return Err(Error::MandateNotFound);
        }
        env.storage().persistent().remove(&key);
        MandateRevoked { allocation_id }.publish(&env);
        Ok(())
    }

    pub fn get_mandate(env: Env, allocation_id: u32) -> Option<Mandate> {
        env.storage()
            .persistent()
            .get(&DataKey::Mandate(allocation_id))
    }

    pub fn set_approver(
        env: Env,
        caller: Address,
        approver: Address,
        enabled: bool,
    ) -> Result<(), Error> {
        Self::require_admin(&env, &caller)?;
        env.storage()
            .persistent()
            .set(&DataKey::Approver(approver.clone()), &enabled);
        RoleUpdated {
            role: symbol_short!("approver"),
            principal: approver,
            enabled,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_settlement_operator(
        env: Env,
        caller: Address,
        operator: Address,
        enabled: bool,
    ) -> Result<(), Error> {
        Self::require_admin(&env, &caller)?;
        env.storage()
            .persistent()
            .set(&DataKey::SettlementOperator(operator.clone()), &enabled);
        RoleUpdated {
            role: symbol_short!("operator"),
            principal: operator,
            enabled,
        }
        .publish(&env);
        Ok(())
    }

    pub fn create_allocation(
        env: Env,
        caller: Address,
        name: Symbol,
        limit: i128,
        protected_reserve_floor: i128,
        max_single_payment: i128,
    ) -> Result<u32, Error> {
        Self::require_setup(&env, &caller)?;
        Self::validate_limits(limit, protected_reserve_floor, max_single_payment)?;
        let id: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextAllocationId)
            .unwrap_or(1);
        let allocation = Allocation {
            id,
            name: name.clone(),
            limit,
            protected_reserve_floor,
            reserved: 0,
            spent: 0,
            active: true,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(id), &allocation);
        env.storage()
            .persistent()
            .set(&DataKey::Policy(id), &Policy { max_single_payment });
        env.storage()
            .instance()
            .set(&DataKey::NextAllocationId, &(id + 1));
        AllocationCreated {
            allocation_id: id,
            name,
            limit,
            protected_reserve_floor,
        }
        .publish(&env);
        Ok(id)
    }

    /// Changes the part of a budget that no payment can touch. Only the financial manager can
    /// do this, so lowering it is how locked money becomes spendable.
    pub fn set_backup_amount(
        env: Env,
        manager: Address,
        allocation_id: u32,
        amount: i128,
    ) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        let mut allocation = Self::read_allocation(&env, allocation_id)?;
        if amount < 0 || amount > allocation.limit {
            return Err(Error::InvalidReserveFloor);
        }
        if amount > allocation.limit - allocation.reserved - allocation.spent {
            return Err(Error::InsufficientAvailableFunds);
        }
        let previous = allocation.protected_reserve_floor;
        allocation.protected_reserve_floor = amount;
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(allocation_id), &allocation);
        BackupAmountSet {
            allocation_id,
            previous,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Once there is a financial manager, the admin can no longer change a budget's limit or
    /// backup amount here. Either one could free money the manager has locked.
    /// Adds a budget with its rules in one signed step. The money comes out of the `from` budget,
    /// or, without one, from money in the contract that no budget has claimed. `allocation_id` must
    /// be the next free number, so a signed request can never create the same budget twice.
    pub fn create_budget(
        env: Env,
        manager: Address,
        allocation_id: u32,
        name: Symbol,
        limit: i128,
        backup_amount: i128,
        max_single_payment: i128,
        categories: Vec<Symbol>,
        recipients: Vec<Address>,
        from: Option<u32>,
    ) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        Self::validate_limits(limit, backup_amount, max_single_payment)?;
        if allocation_id != Self::next_allocation_id(&env) {
            return Err(Error::BudgetNumberTaken);
        }
        match from {
            Some(source) => Self::take_from(&env, source, limit)?,
            None => {
                if limit > Self::unassigned_amount(env.clone())? {
                    return Err(Error::NotEnoughUnassigned);
                }
            }
        }
        let storage = env.storage().persistent();
        storage.set(
            &DataKey::Allocation(allocation_id),
            &Allocation {
                id: allocation_id,
                name: name.clone(),
                limit,
                protected_reserve_floor: backup_amount,
                reserved: 0,
                spent: 0,
                active: true,
            },
        );
        storage.set(
            &DataKey::Policy(allocation_id),
            &Policy { max_single_payment },
        );
        for category in categories.iter() {
            storage.set(&DataKey::AllocationCategory(allocation_id, category), &true);
        }
        for recipient in recipients.iter() {
            if !Self::read_bool(&env, DataKey::Recipient(recipient.clone())) {
                return Err(Error::RecipientNotApproved);
            }
            storage.set(
                &DataKey::AllocationRecipient(allocation_id, recipient),
                &true,
            );
        }
        env.storage()
            .instance()
            .set(&DataKey::NextAllocationId, &(allocation_id + 1));
        AllocationCreated {
            allocation_id,
            name,
            limit,
            protected_reserve_floor: backup_amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Moves unspent money between two budgets. Held money and the backup amount stay put.
    pub fn move_budget_money(
        env: Env,
        manager: Address,
        from: u32,
        to: u32,
        amount: i128,
    ) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        if amount <= 0 || from == to {
            return Err(Error::InvalidAmount);
        }
        Self::take_from(&env, from, amount)?;
        let mut target = Self::read_allocation(&env, to)?;
        if !target.active {
            return Err(Error::AllocationInactive);
        }
        target.limit += amount;
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(to), &target);
        BudgetMoneyMoved { from, to, amount }.publish(&env);
        Ok(())
    }

    /// Closes a budget for good. What is left, backup amount included, moves to `to`, or stays in
    /// the contract outside any budget. What it already spent stays on record.
    pub fn remove_budget(
        env: Env,
        manager: Address,
        allocation_id: u32,
        to: Option<u32>,
    ) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        let mut allocation = Self::read_allocation(&env, allocation_id)?;
        if !allocation.active {
            return Err(Error::AllocationInactive);
        }
        if allocation.reserved > 0 {
            return Err(Error::BudgetHasHeldMoney);
        }
        let storage = env.storage().persistent();
        let amount = allocation.limit - allocation.spent;
        if let Some(target_id) = to {
            let mut target = Self::read_allocation(&env, target_id)?;
            if target_id == allocation_id || !target.active {
                return Err(Error::AllocationInactive);
            }
            target.limit += amount;
            storage.set(&DataKey::Allocation(target_id), &target);
            BudgetMoneyMoved {
                from: allocation_id,
                to: target_id,
                amount,
            }
            .publish(&env);
        }
        allocation.limit = allocation.spent;
        allocation.protected_reserve_floor = 0;
        allocation.active = false;
        storage.set(&DataKey::Allocation(allocation_id), &allocation);
        storage.remove(&DataKey::Mandate(allocation_id));
        AllocationUpdated {
            allocation_id,
            name: allocation.name,
            limit: allocation.limit,
            protected_reserve_floor: 0,
            active: false,
        }
        .publish(&env);
        Ok(())
    }

    /// Sets exactly which budgets may pay `recipient`. An empty list means nobody may pay them.
    pub fn set_payee(
        env: Env,
        manager: Address,
        recipient: Address,
        allocation_ids: Vec<u32>,
    ) -> Result<(), Error> {
        Self::require_manager(&env, &manager)?;
        for id in allocation_ids.iter() {
            Self::read_allocation(&env, id)?;
        }
        let approved = !allocation_ids.is_empty();
        let storage = env.storage().persistent();
        storage.set(&DataKey::Recipient(recipient.clone()), &approved);
        for id in 1..Self::next_allocation_id(&env) {
            let key = DataKey::AllocationRecipient(id, recipient.clone());
            let allowed = allocation_ids.contains(id);
            if Self::read_bool(&env, key.clone()) != allowed {
                storage.set(&key, &allowed);
            }
        }
        RecipientUpdated {
            recipient,
            approved,
        }
        .publish(&env);
        Ok(())
    }

    /// Money in the contract that no budget has claimed.
    pub fn unassigned_amount(env: Env) -> Result<i128, Error> {
        let mut unassigned = Self::treasury_balance(env.clone())?;
        for id in 1..Self::next_allocation_id(&env) {
            if let Ok(allocation) = Self::read_allocation(&env, id) {
                unassigned -= allocation.limit - allocation.spent;
            }
        }
        Ok(unassigned.max(0))
    }

    pub fn configure_allocation(
        env: Env,
        caller: Address,
        allocation_id: u32,
        name: Symbol,
        limit: i128,
        protected_reserve_floor: i128,
        active: bool,
    ) -> Result<(), Error> {
        Self::require_admin(&env, &caller)?;
        let mut allocation = Self::read_allocation(&env, allocation_id)?;
        if limit < 0 || protected_reserve_floor < 0 {
            return Err(Error::InvalidAmount);
        }
        if Self::read_manager(&env).is_some()
            && (limit != allocation.limit
                || protected_reserve_floor != allocation.protected_reserve_floor)
        {
            return Err(Error::Unauthorized);
        }
        if protected_reserve_floor > limit {
            return Err(Error::InvalidReserveFloor);
        }
        if allocation.reserved + allocation.spent + protected_reserve_floor > limit {
            return Err(Error::InsufficientAvailableFunds);
        }
        allocation.name = name;
        allocation.limit = limit;
        allocation.protected_reserve_floor = protected_reserve_floor;
        allocation.active = active;
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(allocation_id), &allocation);
        AllocationUpdated {
            allocation_id,
            name: allocation.name,
            limit,
            protected_reserve_floor,
            active,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_payment_limit(
        env: Env,
        caller: Address,
        allocation_id: u32,
        max_single_payment: i128,
    ) -> Result<(), Error> {
        Self::require_setup(&env, &caller)?;
        if max_single_payment < 0 {
            return Err(Error::InvalidPaymentLimit);
        }
        let allocation = Self::read_allocation(&env, allocation_id)?;
        if max_single_payment > allocation.limit - allocation.protected_reserve_floor {
            return Err(Error::InvalidPaymentLimit);
        }
        env.storage().persistent().set(
            &DataKey::Policy(allocation_id),
            &Policy { max_single_payment },
        );
        PolicyUpdated {
            allocation_id,
            max_single_payment,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_recipient_approval(
        env: Env,
        caller: Address,
        recipient: Address,
        approved: bool,
    ) -> Result<(), Error> {
        Self::require_setup(&env, &caller)?;
        env.storage()
            .persistent()
            .set(&DataKey::Recipient(recipient.clone()), &approved);
        RecipientUpdated {
            recipient,
            approved,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_allocation_recipient(
        env: Env,
        caller: Address,
        allocation_id: u32,
        recipient: Address,
        allowed: bool,
    ) -> Result<(), Error> {
        Self::require_setup(&env, &caller)?;
        Self::read_allocation(&env, allocation_id)?;
        env.storage().persistent().set(
            &DataKey::AllocationRecipient(allocation_id, recipient.clone()),
            &allowed,
        );
        AllocationRecipientUpdated {
            allocation_id,
            recipient,
            allowed,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_allocation_category(
        env: Env,
        caller: Address,
        allocation_id: u32,
        category: Symbol,
        allowed: bool,
    ) -> Result<(), Error> {
        Self::require_setup(&env, &caller)?;
        Self::read_allocation(&env, allocation_id)?;
        env.storage().persistent().set(
            &DataKey::AllocationCategory(allocation_id, category.clone()),
            &allowed,
        );
        AllocationCategoryUpdated {
            allocation_id,
            category,
            allowed,
        }
        .publish(&env);
        Ok(())
    }

    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        from.require_auth();
        let asset = Self::read_asset(&env)?;
        let client = token::Client::new(&env, &asset);
        client.transfer(&from, &env.current_contract_address(), &amount);
        TreasuryDeposit { from, amount }.publish(&env);
        Ok(())
    }

    pub fn treasury_balance(env: Env) -> Result<i128, Error> {
        let asset = Self::read_asset(&env)?;
        Ok(token::Client::new(&env, &asset).balance(&env.current_contract_address()))
    }

    pub fn available_amount(env: Env, allocation_id: u32) -> Result<i128, Error> {
        let allocation = Self::read_allocation(&env, allocation_id)?;
        let available = allocation.limit
            - allocation.reserved
            - allocation.spent
            - allocation.protected_reserve_floor;
        Ok(if available > 0 { available } else { 0 })
    }

    pub fn reserve(
        env: Env,
        requester: Address,
        request_id: BytesN<32>,
        allocation_id: u32,
        recipient: Address,
        amount: i128,
        category: Symbol,
        expires_at: u64,
    ) -> Result<(), Error> {
        requester.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::Reservation(request_id.clone()))
        {
            return Err(Error::RequestAlreadyExists);
        }
        let now = env.ledger().timestamp();
        if expires_at == 0 {
            return Err(Error::MissingExpiry);
        }
        if expires_at <= now {
            return Err(Error::InvalidExpiry);
        }

        let mut allocation = Self::read_allocation(&env, allocation_id)?;
        if !allocation.active {
            return Err(Error::AllocationInactive);
        }
        if !Self::read_bool(&env, DataKey::Recipient(recipient.clone())) {
            return Err(Error::RecipientNotApproved);
        }
        if !Self::read_bool(
            &env,
            DataKey::AllocationRecipient(allocation_id, recipient.clone()),
        ) {
            return Err(Error::RecipientNotAllowed);
        }
        if !Self::read_bool(
            &env,
            DataKey::AllocationCategory(allocation_id, category.clone()),
        ) {
            return Err(Error::CategoryNotAllowed);
        }
        let policy: Policy = env
            .storage()
            .persistent()
            .get(&DataKey::Policy(allocation_id))
            .ok_or(Error::AllocationNotFound)?;
        if amount > policy.max_single_payment {
            return Err(Error::PaymentExceedsLimit);
        }
        let available = allocation.limit
            - allocation.reserved
            - allocation.spent
            - allocation.protected_reserve_floor;
        if available < amount {
            return Err(Error::InsufficientAvailableFunds);
        }

        allocation.reserved += amount;
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(allocation_id), &allocation);
        let reservation = Reservation {
            request_id: request_id.clone(),
            allocation_id,
            requester,
            recipient,
            amount,
            category,
            created_at: now,
            expires_at,
            status: ReservationStatus::Pending,
            settlement_ref: None,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Reservation(request_id.clone()), &reservation);
        ReservationCreated {
            request_id,
            allocation_id,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn approve(env: Env, approver: Address, request_id: BytesN<32>) -> Result<(), Error> {
        Self::require_approver(&env, &approver)?;
        let mut reservation = Self::read_reservation(&env, request_id.clone())?;
        if reservation.status != ReservationStatus::Pending {
            return Err(Error::InvalidReservationState);
        }
        if env.ledger().timestamp() >= reservation.expires_at {
            return Err(Error::PaymentExpired);
        }
        reservation.status = ReservationStatus::Approved;
        env.storage()
            .persistent()
            .set(&DataKey::Reservation(request_id.clone()), &reservation);
        ReservationApproved {
            request_id,
            approver,
        }
        .publish(&env);
        Ok(())
    }

    pub fn reject(
        env: Env,
        approver: Address,
        request_id: BytesN<32>,
        reason: Symbol,
    ) -> Result<(), Error> {
        Self::require_approver(&env, &approver)?;
        let mut reservation = Self::read_reservation(&env, request_id.clone())?;
        if reservation.status != ReservationStatus::Pending {
            return Err(Error::InvalidReservationState);
        }
        Self::release_internal(
            &env,
            &mut reservation,
            ReservationStatus::Rejected,
            reason.clone(),
        )?;
        ReservationRejected {
            request_id,
            approver,
            reason,
        }
        .publish(&env);
        Ok(())
    }

    pub fn cancel(env: Env, requester: Address, request_id: BytesN<32>) -> Result<(), Error> {
        requester.require_auth();
        let mut reservation = Self::read_reservation(&env, request_id.clone())?;
        if reservation.requester != requester {
            return Err(Error::Unauthorized);
        }
        if !matches!(
            reservation.status,
            ReservationStatus::Pending | ReservationStatus::Approved
        ) {
            return Err(Error::InvalidReservationState);
        }
        Self::release_internal(
            &env,
            &mut reservation,
            ReservationStatus::Released,
            symbol_short!("cancelled"),
        )?;
        ReservationReleased {
            request_id,
            reason: symbol_short!("cancelled"),
        }
        .publish(&env);
        Ok(())
    }

    pub fn expire(env: Env, request_id: BytesN<32>) -> Result<(), Error> {
        let mut reservation = Self::read_reservation(&env, request_id.clone())?;
        if !matches!(
            reservation.status,
            ReservationStatus::Pending | ReservationStatus::Approved
        ) {
            return Err(Error::InvalidReservationState);
        }
        if env.ledger().timestamp() < reservation.expires_at {
            return Err(Error::PaymentNotExpired);
        }
        Self::release_internal(
            &env,
            &mut reservation,
            ReservationStatus::Expired,
            symbol_short!("expired"),
        )?;
        ReservationExpired { request_id }.publish(&env);
        Ok(())
    }

    pub fn fail(
        env: Env,
        operator: Address,
        request_id: BytesN<32>,
        reason: Symbol,
    ) -> Result<(), Error> {
        operator.require_auth();
        if !Self::read_bool(&env, DataKey::SettlementOperator(operator.clone())) {
            return Err(Error::Unauthorized);
        }
        let mut reservation = Self::read_reservation(&env, request_id.clone())?;
        if reservation.status != ReservationStatus::Approved {
            return Err(Error::InvalidReservationState);
        }
        Self::release_internal(
            &env,
            &mut reservation,
            ReservationStatus::Failed,
            reason.clone(),
        )?;
        ReservationFailed {
            request_id,
            operator,
            reason,
        }
        .publish(&env);
        Ok(())
    }

    pub fn settle(
        env: Env,
        operator: Address,
        request_id: BytesN<32>,
        settlement_ref: BytesN<32>,
    ) -> Result<(), Error> {
        operator.require_auth();
        if !Self::read_bool(&env, DataKey::SettlementOperator(operator.clone())) {
            return Err(Error::Unauthorized);
        }
        let mut reservation = Self::read_reservation(&env, request_id.clone())?;
        if reservation.status != ReservationStatus::Approved {
            return Err(Error::InvalidReservationState);
        }
        Self::pay_out(&env, &mut reservation, settlement_ref)
    }

    /// Pays a held request under the manager's mandate, without a separate approval.
    pub fn agent_pay(
        env: Env,
        agent: Address,
        request_id: BytesN<32>,
        settlement_ref: BytesN<32>,
    ) -> Result<(), Error> {
        agent.require_auth();
        let mut reservation = Self::read_reservation(&env, request_id.clone())?;
        if reservation.status != ReservationStatus::Pending {
            return Err(Error::InvalidReservationState);
        }
        let now = env.ledger().timestamp();
        if now >= reservation.expires_at {
            return Err(Error::PaymentExpired);
        }
        let key = DataKey::Mandate(reservation.allocation_id);
        let mut mandate: Mandate = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::MandateNotFound)?;
        if mandate.agent != agent {
            return Err(Error::Unauthorized);
        }
        if now >= mandate.expires_at {
            return Err(Error::MandateExpired);
        }
        if reservation.amount > mandate.max_payment
            || reservation.amount > mandate.total_limit - mandate.spent
        {
            return Err(Error::MandateExceeded);
        }
        mandate.spent += reservation.amount;
        env.storage().persistent().set(&key, &mandate);
        AgentPayment {
            request_id,
            agent,
            amount: reservation.amount,
            mandate_spent: mandate.spent,
        }
        .publish(&env);
        Self::pay_out(&env, &mut reservation, settlement_ref)
    }

    pub fn get_allocation(env: Env, allocation_id: u32) -> Result<Allocation, Error> {
        Self::read_allocation(&env, allocation_id)
    }

    pub fn get_policy(env: Env, allocation_id: u32) -> Result<Policy, Error> {
        Self::read_policy(&env, allocation_id)
    }

    pub fn get_reservation(env: Env, request_id: BytesN<32>) -> Result<Reservation, Error> {
        Self::read_reservation(&env, request_id)
    }

    pub fn list_allocation_ids(env: Env) -> Result<Vec<u32>, Error> {
        Self::read_admin(&env)?;
        let next: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextAllocationId)
            .unwrap_or(1);
        let mut ids = Vec::new(&env);
        let mut id = 1;
        while id < next {
            if env.storage().persistent().has(&DataKey::Allocation(id)) {
                ids.push_back(id);
            }
            id += 1;
        }
        Ok(ids)
    }

    fn pay_out(
        env: &Env,
        reservation: &mut Reservation,
        settlement_ref: BytesN<32>,
    ) -> Result<(), Error> {
        let asset = Self::read_asset(env)?;
        let client = token::Client::new(env, &asset);
        let balance = client.balance(&env.current_contract_address());
        if balance < reservation.amount {
            return Err(Error::ContractNotFunded);
        }
        client.transfer(
            &env.current_contract_address(),
            &reservation.recipient,
            &reservation.amount,
        );

        let mut allocation = Self::read_allocation(env, reservation.allocation_id)?;
        allocation.reserved -= reservation.amount;
        allocation.spent += reservation.amount;
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(reservation.allocation_id), &allocation);

        reservation.status = ReservationStatus::Settled;
        reservation.settlement_ref = Some(settlement_ref.clone());
        env.storage().persistent().set(
            &DataKey::Reservation(reservation.request_id.clone()),
            reservation,
        );
        SettlementConfirmed {
            request_id: reservation.request_id.clone(),
            allocation_id: reservation.allocation_id,
            amount: reservation.amount,
            settlement_ref,
        }
        .publish(env);
        Ok(())
    }

    fn read_manager(env: &Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::Manager)
    }

    fn require_manager(env: &Env, caller: &Address) -> Result<(), Error> {
        caller.require_auth();
        match Self::read_manager(env) {
            Some(manager) if manager == *caller => Ok(()),
            _ => Err(Error::Unauthorized),
        }
    }

    /// Once a manager is named, nobody else can approve, whatever approver roles exist.
    fn require_approver(env: &Env, approver: &Address) -> Result<(), Error> {
        if Self::read_manager(env).is_some() {
            return Self::require_manager(env, approver);
        }
        approver.require_auth();
        if !Self::read_bool(env, DataKey::Approver(approver.clone())) {
            return Err(Error::Unauthorized);
        }
        Ok(())
    }

    fn read_admin(env: &Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)
    }

    fn read_asset(env: &Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Asset)
            .ok_or(Error::NotInitialized)
    }

    fn require_admin(env: &Env, caller: &Address) -> Result<(), Error> {
        let admin = Self::read_admin(env)?;
        caller.require_auth();
        if *caller != admin {
            return Err(Error::Unauthorized);
        }
        Ok(())
    }

    /// The admin sets up a new contract. Once a manager is named, only they can change who and
    /// what gets paid.
    fn require_setup(env: &Env, caller: &Address) -> Result<(), Error> {
        Self::require_admin(env, caller)?;
        if Self::read_manager(env).is_some() {
            return Err(Error::Unauthorized);
        }
        Ok(())
    }

    fn next_allocation_id(env: &Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::NextAllocationId)
            .unwrap_or(1)
    }

    fn take_from(env: &Env, allocation_id: u32, amount: i128) -> Result<(), Error> {
        let mut allocation = Self::read_allocation(env, allocation_id)?;
        if !allocation.active {
            return Err(Error::AllocationInactive);
        }
        let free = allocation.limit
            - allocation.reserved
            - allocation.spent
            - allocation.protected_reserve_floor;
        if amount > free {
            return Err(Error::InsufficientAvailableFunds);
        }
        allocation.limit -= amount;
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(allocation_id), &allocation);
        Ok(())
    }

    fn read_bool(env: &Env, key: DataKey) -> bool {
        env.storage().persistent().get(&key).unwrap_or(false)
    }

    fn read_allocation(env: &Env, allocation_id: u32) -> Result<Allocation, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Allocation(allocation_id))
            .ok_or(Error::AllocationNotFound)
    }

    fn read_policy(env: &Env, allocation_id: u32) -> Result<Policy, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Policy(allocation_id))
            .ok_or(Error::AllocationNotFound)
    }

    fn read_reservation(env: &Env, request_id: BytesN<32>) -> Result<Reservation, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Reservation(request_id))
            .ok_or(Error::ReservationNotFound)
    }

    fn validate_limits(
        limit: i128,
        protected_reserve_floor: i128,
        max_single_payment: i128,
    ) -> Result<(), Error> {
        if limit <= 0 || max_single_payment < 0 {
            return Err(Error::InvalidAmount);
        }
        if protected_reserve_floor < 0 || protected_reserve_floor > limit {
            return Err(Error::InvalidReserveFloor);
        }
        if max_single_payment > limit - protected_reserve_floor {
            return Err(Error::InvalidPaymentLimit);
        }
        Ok(())
    }

    fn release_internal(
        env: &Env,
        reservation: &mut Reservation,
        status: ReservationStatus,
        reason: Symbol,
    ) -> Result<(), Error> {
        let mut allocation = Self::read_allocation(env, reservation.allocation_id)?;
        if allocation.reserved < reservation.amount {
            return Err(Error::InvalidReservationState);
        }
        allocation.reserved -= reservation.amount;
        reservation.status = status;
        env.storage()
            .persistent()
            .set(&DataKey::Allocation(reservation.allocation_id), &allocation);
        env.storage().persistent().set(
            &DataKey::Reservation(reservation.request_id.clone()),
            reservation,
        );
        ReservationReleased {
            request_id: reservation.request_id.clone(),
            reason,
        }
        .publish(env);
        Ok(())
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, Ledger},
        token::StellarAssetClient,
    };

    fn setup() -> (
        Env,
        TreasuryContractClient<'static>,
        Address,
        Address,
        Address,
        Address,
    ) {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let requester = Address::generate(&env);
        let approver = Address::generate(&env);
        let recipient = Address::generate(&env);
        let asset_admin = Address::generate(&env);
        let asset = env
            .register_stellar_asset_contract_v2(asset_admin.clone())
            .address();
        let token_admin = StellarAssetClient::new(&env, &asset);
        token_admin.mint(&admin, &1_000_000i128);
        let contract_id = env.register(TreasuryContract, ());
        let client = TreasuryContractClient::new(&env, &contract_id);
        client.initialize(&admin, &asset);
        client.set_approver(&admin, &approver, &true);
        client.set_settlement_operator(&admin, &admin, &true);
        client.set_recipient_approval(&admin, &recipient, &true);
        let allocation_id =
            client.create_allocation(&admin, &symbol_short!("alpha"), &1_000i128, &0, &1_000i128);
        client.set_allocation_recipient(&admin, &allocation_id, &recipient, &true);
        client.set_allocation_category(&admin, &allocation_id, &symbol_short!("dev"), &true);
        client.deposit(&admin, &100_000i128);
        (env, client, admin, requester, approver, recipient)
    }

    fn request_id(env: &Env, value: u8) -> BytesN<32> {
        BytesN::from_array(env, &[value; 32])
    }

    #[test]
    fn reserves_approves_and_settles() {
        let (env, client, _admin, requester, approver, recipient) = setup();
        let request = request_id(&env, 1);
        client.reserve(
            &requester,
            &request,
            &1,
            &recipient,
            &400,
            &symbol_short!("dev"),
            &100,
        );
        let allocation = client.get_allocation(&1);
        assert_eq!(allocation.reserved, 400);
        client.approve(&approver, &request);
        client.settle(&_admin, &request, &request_id(&env, 9));
        let allocation = client.get_allocation(&1);
        assert_eq!(allocation.reserved, 0);
        assert_eq!(allocation.spent, 400);
        assert_eq!(
            client.get_reservation(&request).status,
            ReservationStatus::Settled
        );
        let duplicate = client
            .try_settle(&_admin, &request, &request_id(&env, 10))
            .unwrap_err();
        assert_eq!(duplicate, Ok(Error::InvalidReservationState));
    }

    #[test]
    fn prevents_two_reservations_from_exceeding_available_funds() {
        let (env, client, _admin, requester, _approver, recipient) = setup();
        client.reserve(
            &requester,
            &request_id(&env, 1),
            &1,
            &recipient,
            &600,
            &symbol_short!("dev"),
            &100,
        );
        let error = client
            .try_reserve(
                &requester,
                &request_id(&env, 2),
                &1,
                &recipient,
                &401,
                &symbol_short!("dev"),
                &100,
            )
            .unwrap_err();
        assert_eq!(error, Ok(Error::InsufficientAvailableFunds));
    }

    #[test]
    fn nobody_but_the_manager_can_upgrade_the_contract() {
        let (env, client, admin, _requester, approver, _recipient) = setup();
        let code = BytesN::from_array(&env, &[7; 32]);
        let before_manager = client.try_upgrade(&admin, &code).unwrap_err();
        assert_eq!(before_manager, Ok(Error::Unauthorized));
        client.set_manager(&admin, &Address::generate(&env));
        for caller in [&admin, &approver] {
            let refused = client.try_upgrade(caller, &code).unwrap_err();
            assert_eq!(refused, Ok(Error::Unauthorized));
        }
    }

    #[test]
    fn only_the_manager_can_change_a_backup_amount() {
        let (env, client, admin, requester, _approver, recipient) = setup();
        client.configure_allocation(&admin, &1, &symbol_short!("alpha"), &1_000, &200, &true);
        let manager = Address::generate(&env);
        client.set_manager(&admin, &manager);

        let by_admin = client.try_set_backup_amount(&admin, &1, &0).unwrap_err();
        assert_eq!(by_admin, Ok(Error::Unauthorized));
        for (limit, floor) in [(1_000, 0), (1_200, 200)] {
            let around = client
                .try_configure_allocation(
                    &admin,
                    &1,
                    &symbol_short!("alpha"),
                    &limit,
                    &floor,
                    &true,
                )
                .unwrap_err();
            assert_eq!(around, Ok(Error::Unauthorized));
        }
        assert_eq!(client.available_amount(&1), 800);

        let reserve = |byte: u8, amount: i128| {
            client.try_reserve(
                &requester,
                &request_id(&env, byte),
                &1,
                &recipient,
                &amount,
                &symbol_short!("dev"),
                &100,
            )
        };
        assert!(reserve(1, 900).is_err());
        client.set_backup_amount(&manager, &1, &50);
        assert!(reserve(2, 900).is_ok());

        // Money already promised cannot be locked again.
        let promised = client
            .try_set_backup_amount(&manager, &1, &101)
            .unwrap_err();
        assert_eq!(promised, Ok(Error::InsufficientAvailableFunds));
        let negative = client.try_set_backup_amount(&manager, &1, &-1).unwrap_err();
        assert_eq!(negative, Ok(Error::InvalidReserveFloor));
        client.set_backup_amount(&manager, &1, &100);
        assert_eq!(client.available_amount(&1), 0);
    }

    #[test]
    fn only_the_manager_can_change_budgets_and_payees_once_named() {
        let (env, client, admin, _, _, recipient) = setup();
        client.set_manager(&admin, &Address::generate(&env));
        let refused = Ok(Error::Unauthorized);
        let dev = symbol_short!("dev");
        let (categories, nobody) = (Vec::from_array(&env, [dev.clone()]), Vec::new(&env));
        assert_eq!(
            client
                .try_create_allocation(&admin, &dev, &100, &0, &100)
                .unwrap_err(),
            refused
        );
        assert_eq!(
            client
                .try_set_payment_limit(&admin, &1, &1_000)
                .unwrap_err(),
            refused
        );
        assert_eq!(
            client
                .try_set_recipient_approval(&admin, &recipient, &true)
                .unwrap_err(),
            refused
        );
        assert_eq!(
            client
                .try_set_allocation_recipient(&admin, &1, &recipient, &true)
                .unwrap_err(),
            refused
        );
        assert_eq!(
            client
                .try_set_allocation_category(&admin, &1, &dev, &true)
                .unwrap_err(),
            refused
        );
        assert_eq!(
            client
                .try_create_budget(
                    &admin,
                    &2,
                    &dev,
                    &100,
                    &0,
                    &100,
                    &categories,
                    &nobody,
                    &None
                )
                .unwrap_err(),
            refused
        );
        assert_eq!(
            client
                .try_move_budget_money(&admin, &1, &1, &1)
                .unwrap_err(),
            refused
        );
        assert_eq!(
            client
                .try_set_payee(&admin, &recipient, &Vec::from_array(&env, [1u32]))
                .unwrap_err(),
            refused
        );
    }

    #[test]
    fn a_new_budget_only_uses_money_that_is_really_there() {
        let (env, client, admin, requester, _, recipient) = setup();
        let manager = Address::generate(&env);
        client.set_manager(&admin, &manager);
        let design = symbol_short!("design");
        let categories = Vec::from_array(&env, [design.clone()]);
        let payees = Vec::from_array(&env, [recipient.clone()]);
        // 100,000 was deposited and alpha claims 1,000 of it.
        assert_eq!(client.unassigned_amount(), 99_000);
        let create = |id: u32, limit: i128, from: Option<u32>| {
            client.try_create_budget(
                &manager,
                &id,
                &design,
                &limit,
                &10,
                &50,
                &categories,
                &payees,
                &from,
            )
        };
        assert_eq!(
            create(2, 99_001, None).unwrap_err(),
            Ok(Error::NotEnoughUnassigned)
        );
        assert_eq!(
            create(3, 100, None).unwrap_err(),
            Ok(Error::BudgetNumberTaken)
        );
        create(2, 99_000, None).unwrap().unwrap();
        assert_eq!(client.unassigned_amount(), 0);
        assert_eq!(
            create(3, 1, None).unwrap_err(),
            Ok(Error::InvalidReserveFloor)
        );
        assert_eq!(
            create(3, 1_001, Some(1)).unwrap_err(),
            Ok(Error::InsufficientAvailableFunds)
        );
        create(3, 400, Some(1)).unwrap().unwrap();
        assert_eq!(client.get_allocation(&1).limit, 600);
        assert_eq!(client.unassigned_amount(), 0);
        // The new budget can pay its payee for its own type of spending, up to its own limit.
        let reserve = |id: u8, amount: i128, category: Symbol| {
            client.try_reserve(
                &requester,
                &request_id(&env, id),
                &3,
                &recipient,
                &amount,
                &category,
                &100,
            )
        };
        reserve(1, 50, design.clone()).unwrap().unwrap();
        assert_eq!(
            reserve(2, 51, design).unwrap_err(),
            Ok(Error::PaymentExceedsLimit)
        );
        assert_eq!(
            reserve(3, 5, symbol_short!("dev")).unwrap_err(),
            Ok(Error::CategoryNotAllowed)
        );
    }

    #[test]
    fn a_new_budget_cannot_name_an_unapproved_payee() {
        let (env, client, admin, _, _, _) = setup();
        let manager = Address::generate(&env);
        client.set_manager(&admin, &manager);
        let name = symbol_short!("design");
        let stranger = Vec::from_array(&env, [Address::generate(&env)]);
        let error = client
            .try_create_budget(
                &manager,
                &2,
                &name,
                &100,
                &0,
                &100,
                &Vec::from_array(&env, [name.clone()]),
                &stranger,
                &Some(1),
            )
            .unwrap_err();
        assert_eq!(error, Ok(Error::RecipientNotApproved));
        assert_eq!(client.get_allocation(&1).limit, 1_000);
    }

    #[test]
    fn moving_money_leaves_holds_and_the_backup_amount_alone() {
        let (env, client, admin, requester, _, recipient) = setup();
        let manager = Address::generate(&env);
        client.create_allocation(&admin, &symbol_short!("beta"), &500, &0, &500);
        client.set_manager(&admin, &manager);
        client.set_backup_amount(&manager, &1, &300);
        hold(&env, &client, &requester, &recipient, 1, 200);
        let too_much = client
            .try_move_budget_money(&manager, &1, &2, &501)
            .unwrap_err();
        assert_eq!(too_much, Ok(Error::InsufficientAvailableFunds));
        for (from, to, amount) in [(1, 1, 5), (1, 2, 0), (1, 2, -5)] {
            let invalid = client
                .try_move_budget_money(&manager, &from, &to, &amount)
                .unwrap_err();
            assert_eq!(invalid, Ok(Error::InvalidAmount));
        }
        client.move_budget_money(&manager, &1, &2, &500);
        assert_eq!(client.available_amount(&1), 0);
        assert_eq!(client.available_amount(&2), 1_000);
        assert_eq!(client.get_allocation(&1).protected_reserve_floor, 300);
    }

    #[test]
    fn removing_a_budget_returns_its_money_and_stops_payments() {
        let (env, client, admin, requester, _, recipient) = setup();
        let manager = Address::generate(&env);
        client.create_allocation(&admin, &symbol_short!("beta"), &500, &0, &500);
        client.set_manager(&admin, &manager);
        let limit = client.get_allocation(&1).limit;
        let refused = client.try_remove_budget(&admin, &1, &Some(2)).unwrap_err();
        assert_eq!(refused, Ok(Error::Unauthorized));
        let id = hold(&env, &client, &requester, &recipient, 1, 200);
        let held = client
            .try_remove_budget(&manager, &1, &Some(2))
            .unwrap_err();
        assert_eq!(held, Ok(Error::BudgetHasHeldMoney));
        client.cancel(&requester, &id);
        let itself = client
            .try_remove_budget(&manager, &1, &Some(1))
            .unwrap_err();
        assert_eq!(itself, Ok(Error::AllocationInactive));

        client.remove_budget(&manager, &1, &Some(2));
        assert!(!client.get_allocation(&1).active);
        assert_eq!(client.get_allocation(&1).limit, 0);
        assert_eq!(client.get_allocation(&2).limit, 500 + limit);
        let again = client.try_remove_budget(&manager, &1, &None).unwrap_err();
        assert_eq!(again, Ok(Error::AllocationInactive));

        let before = client.unassigned_amount();
        client.remove_budget(&manager, &2, &None);
        assert!(client.unassigned_amount() >= before);
        assert!(!client.get_allocation(&2).active);
    }

    #[test]
    fn a_payee_can_only_be_paid_from_the_budgets_listed() {
        let (env, client, admin, requester, _, recipient) = setup();
        let manager = Address::generate(&env);
        client.create_allocation(&admin, &symbol_short!("beta"), &500, &0, &500);
        client.set_allocation_category(&admin, &2, &symbol_short!("dev"), &true);
        client.set_manager(&admin, &manager);
        let pay = |id: u8, allocation: u32| {
            client.try_reserve(
                &requester,
                &request_id(&env, id),
                &allocation,
                &recipient,
                &5,
                &symbol_short!("dev"),
                &100,
            )
        };
        client.set_payee(&manager, &recipient, &Vec::from_array(&env, [2u32]));
        pay(1, 2).unwrap().unwrap();
        assert_eq!(pay(2, 1).unwrap_err(), Ok(Error::RecipientNotAllowed));
        client.set_payee(&manager, &recipient, &Vec::new(&env));
        assert_eq!(pay(3, 2).unwrap_err(), Ok(Error::RecipientNotApproved));
        let missing = client
            .try_set_payee(&manager, &recipient, &Vec::from_array(&env, [9u32]))
            .unwrap_err();
        assert_eq!(missing, Ok(Error::AllocationNotFound));
    }

    #[test]
    fn protected_reserve_floor_reduces_available_capacity() {
        let (env, client, admin, requester, _approver, recipient) = setup();
        client.configure_allocation(&admin, &1, &symbol_short!("alpha"), &1_000, &200, &true);
        assert_eq!(client.available_amount(&1), 800);
        let error = client
            .try_reserve(
                &requester,
                &request_id(&env, 1),
                &1,
                &recipient,
                &801,
                &symbol_short!("dev"),
                &100,
            )
            .unwrap_err();
        assert_eq!(error, Ok(Error::InsufficientAvailableFunds));
        client.reserve(
            &requester,
            &request_id(&env, 2),
            &1,
            &recipient,
            &800,
            &symbol_short!("dev"),
            &100,
        );
        assert_eq!(client.available_amount(&1), 0);
    }

    #[test]
    fn rejects_unauthorized_recipient_and_category() {
        let (env, client, _admin, requester, _approver, recipient) = setup();
        let other_recipient = Address::generate(&env);
        let recipient_error = client
            .try_reserve(
                &requester,
                &request_id(&env, 1),
                &1,
                &other_recipient,
                &10,
                &symbol_short!("dev"),
                &100,
            )
            .unwrap_err();
        assert_eq!(recipient_error, Ok(Error::RecipientNotApproved));
        let category_error = client
            .try_reserve(
                &requester,
                &request_id(&env, 2),
                &1,
                &recipient,
                &10,
                &symbol_short!("ops"),
                &100,
            )
            .unwrap_err();
        assert_eq!(category_error, Ok(Error::CategoryNotAllowed));
    }

    #[test]
    fn cancellation_and_expiry_release_reservation() {
        let (env, client, _admin, requester, _approver, recipient) = setup();
        let first = request_id(&env, 1);
        client.reserve(
            &requester,
            &first,
            &1,
            &recipient,
            &100,
            &symbol_short!("dev"),
            &100,
        );
        client.cancel(&requester, &first);
        assert_eq!(client.get_allocation(&1).reserved, 0);
        let second = request_id(&env, 2);
        client.reserve(
            &requester,
            &second,
            &1,
            &recipient,
            &100,
            &symbol_short!("dev"),
            &100,
        );
        env.ledger().set_timestamp(100);
        client.expire(&second);
        assert_eq!(
            client.get_reservation(&second).status,
            ReservationStatus::Expired
        );
        assert_eq!(client.get_allocation(&1).reserved, 0);
    }

    #[test]
    fn failed_settlement_releases_reservation() {
        let (env, client, admin, requester, approver, recipient) = setup();
        let request = request_id(&env, 3);
        client.reserve(
            &requester,
            &request,
            &1,
            &recipient,
            &100,
            &symbol_short!("dev"),
            &100,
        );
        client.approve(&approver, &request);
        client.fail(&admin, &request, &symbol_short!("network"));
        assert_eq!(client.get_allocation(&1).reserved, 0);
        assert_eq!(client.get_allocation(&1).spent, 0);
        assert_eq!(
            client.get_reservation(&request).status,
            ReservationStatus::Failed
        );
    }

    #[test]
    fn rejects_invalid_amount_and_allocation_state() {
        let (env, client, admin, requester, _approver, recipient) = setup();
        let amount_error = client
            .try_reserve(
                &requester,
                &request_id(&env, 4),
                &1,
                &recipient,
                &0,
                &symbol_short!("dev"),
                &100,
            )
            .unwrap_err();
        assert_eq!(amount_error, Ok(Error::InvalidAmount));

        client.configure_allocation(&admin, &1, &symbol_short!("alpha"), &1_000, &0, &false);
        let inactive_error = client
            .try_reserve(
                &requester,
                &request_id(&env, 5),
                &1,
                &recipient,
                &10,
                &symbol_short!("dev"),
                &100,
            )
            .unwrap_err();
        assert_eq!(inactive_error, Ok(Error::AllocationInactive));

        let missing_error = client
            .try_reserve(
                &requester,
                &request_id(&env, 6),
                &99,
                &recipient,
                &10,
                &symbol_short!("dev"),
                &100,
            )
            .unwrap_err();
        assert_eq!(missing_error, Ok(Error::AllocationNotFound));
    }

    #[test]
    fn duplicate_request_id_is_rejected() {
        let (env, client, _admin, requester, _approver, recipient) = setup();
        let request = request_id(&env, 1);
        client.reserve(
            &requester,
            &request,
            &1,
            &recipient,
            &100,
            &symbol_short!("dev"),
            &100,
        );
        let error = client
            .try_reserve(
                &requester,
                &request,
                &1,
                &recipient,
                &100,
                &symbol_short!("dev"),
                &100,
            )
            .unwrap_err();
        assert_eq!(error, Ok(Error::RequestAlreadyExists));
    }

    fn hold(
        env: &Env,
        client: &TreasuryContractClient,
        requester: &Address,
        recipient: &Address,
        id: u8,
        amount: i128,
    ) -> BytesN<32> {
        let request = request_id(env, id);
        client.reserve(
            requester,
            &request,
            &1,
            recipient,
            &amount,
            &symbol_short!("dev"),
            &1_000,
        );
        request
    }

    #[test]
    fn only_the_manager_can_approve_once_named() {
        let (env, client, admin, requester, approver, recipient) = setup();
        let manager = Address::generate(&env);
        client.set_manager(&admin, &manager);
        let request = hold(&env, &client, &requester, &recipient, 1, 100);
        for caller in [&admin, &approver] {
            let error = client.try_approve(caller, &request).unwrap_err();
            assert_eq!(error, Ok(Error::Unauthorized));
        }
        // The admin key cannot take the role back.
        let error = client.try_set_manager(&admin, &admin).unwrap_err();
        assert_eq!(error, Ok(Error::Unauthorized));
        client.approve(&manager, &request);
        client.settle(&admin, &request, &request_id(&env, 9));
        assert_eq!(client.get_allocation(&1).spent, 100);
    }

    #[test]
    fn only_the_manager_can_grant_or_revoke_a_mandate() {
        let (env, client, admin, _requester, _approver, _recipient) = setup();
        let before_manager = client
            .try_grant_mandate(&admin, &1, &admin, &100, &200, &1_000)
            .unwrap_err();
        assert_eq!(before_manager, Ok(Error::Unauthorized));
        let manager = Address::generate(&env);
        client.set_manager(&admin, &manager);
        let by_admin = client
            .try_grant_mandate(&admin, &1, &admin, &100, &200, &1_000)
            .unwrap_err();
        assert_eq!(by_admin, Ok(Error::Unauthorized));
        let too_small = client
            .try_grant_mandate(&manager, &1, &admin, &100, &99, &1_000)
            .unwrap_err();
        assert_eq!(too_small, Ok(Error::InvalidMandate));
        client.grant_mandate(&manager, &1, &admin, &100, &200, &1_000);
        assert!(client.try_revoke_mandate(&admin, &1).is_err());
        client.revoke_mandate(&manager, &1);
        assert_eq!(client.get_mandate(&1), None);
    }

    #[test]
    fn agent_pays_only_within_its_mandate() {
        let (env, client, admin, requester, _approver, recipient) = setup();
        let manager = Address::generate(&env);
        let agent = Address::generate(&env);
        let reference = request_id(&env, 99);
        client.set_manager(&admin, &manager);
        let first = hold(&env, &client, &requester, &recipient, 1, 100);
        let without = client
            .try_agent_pay(&agent, &first, &reference)
            .unwrap_err();
        assert_eq!(without, Ok(Error::MandateNotFound));

        client.grant_mandate(&manager, &1, &agent, &100, &150, &500);
        let stranger = client
            .try_agent_pay(&requester, &first, &reference)
            .unwrap_err();
        assert_eq!(stranger, Ok(Error::Unauthorized));
        client.agent_pay(&agent, &first, &reference);
        assert_eq!(client.get_mandate(&1).unwrap().spent, 100);
        assert_eq!(client.get_allocation(&1).spent, 100);
        assert_eq!(client.get_allocation(&1).reserved, 0);
        let twice = client
            .try_agent_pay(&agent, &first, &reference)
            .unwrap_err();
        assert_eq!(twice, Ok(Error::InvalidReservationState));

        let over_each = hold(&env, &client, &requester, &recipient, 2, 101);
        let over_total = hold(&env, &client, &requester, &recipient, 3, 51);
        for request in [&over_each, &over_total] {
            let error = client
                .try_agent_pay(&agent, request, &reference)
                .unwrap_err();
            assert_eq!(error, Ok(Error::MandateExceeded));
        }

        let in_limits = hold(&env, &client, &requester, &recipient, 4, 50);
        env.ledger().set_timestamp(500);
        let expired = client
            .try_agent_pay(&agent, &in_limits, &reference)
            .unwrap_err();
        assert_eq!(expired, Ok(Error::MandateExpired));
        // The manager can still approve what the agent could not pay.
        client.approve(&manager, &over_each);
        client.settle(&admin, &over_each, &reference);
        assert_eq!(client.get_allocation(&1).spent, 201);
    }
}
