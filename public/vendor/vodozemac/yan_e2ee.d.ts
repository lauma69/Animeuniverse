/* tslint:disable */
/* eslint-disable */

/**
 * A device's long-term Olm account: its identity keys, and the one-time and fallback keys others use to start
 * sessions with it.
 */
export class Account {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Accepts a session another device started: `body` is its first (pre-key) message. The one-time key it used is
     * consumed.
     */
    create_inbound_session(identity_key: string, message_type: number, body: string): InboundSession;
    /**
     * Starts a session with a device from its identity key and a one-time key claimed from the server.
     */
    create_outbound_session(identity_key: string, one_time_key: string): Session;
    /**
     * The unpublished fallback key, `{keyId: key}` (empty once published).
     */
    fallback_key(): any;
    /**
     * Restores an account from `pickle()`.
     */
    static from_pickle(pickle: string, key: Uint8Array | number[]): Account;
    generate_fallback_key(): void;
    generate_one_time_keys(count: number): void;
    /**
     * Call once the keys are on the server.
     */
    mark_keys_as_published(): void;
    /**
     * How many one-time keys the account can hold.
     */
    max_one_time_keys(): number;
    /**
     * A new account with fresh identity keys.
     */
    constructor();
    /**
     * The unpublished one-time keys, `{keyId: key}`.
     */
    one_time_keys(): any;
    /**
     * The account's state, encrypted with `key`.
     */
    pickle(key: Uint8Array | number[]): string;
    /**
     * Signs a message with the Ed25519 key.
     */
    sign(message: string): string;
    /**
     * The Curve25519 identity key.
     */
    readonly curve25519: string;
    /**
     * The Ed25519 signing key.
     */
    readonly ed25519: string;
}

/**
 * A decrypted group message and its index (for replay detection).
 */
export class GroupDecrypted {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    message_index: number;
    plaintext: string;
}

/**
 * The sending side of a Megolm group session: one per conversation per epoch, on the sending device.
 */
export class GroupSession {
    free(): void;
    [Symbol.dispose](): void;
    encrypt(plaintext: string): string;
    static from_pickle(pickle: string, key: Uint8Array | number[]): GroupSession;
    constructor();
    pickle(key: Uint8Array | number[]): string;
    readonly message_index: number;
    readonly session_id: string;
    /**
     * The key to share (over Olm) with every member device, so they can decrypt from now on.
     */
    readonly session_key: string;
}

/**
 * The receiving side of a Megolm group session.
 */
export class InboundGroupSession {
    free(): void;
    [Symbol.dispose](): void;
    decrypt(ciphertext: string): GroupDecrypted;
    /**
     * The session from its first known index, to forward to another of your own devices (history on a new device).
     */
    export(): string;
    static from_pickle(pickle: string, key: Uint8Array | number[]): InboundGroupSession;
    /**
     * A session forwarded by another of your devices (`export()`).
     */
    static import(exported: string): InboundGroupSession;
    constructor(session_key: string);
    pickle(key: Uint8Array | number[]): string;
    readonly first_known_index: number;
    readonly session_id: string;
}

/**
 * The result of accepting a session: the session, and the first message's plaintext.
 */
export class InboundSession {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * The session (once).
     */
    take_session(): Session;
    readonly plaintext: string;
}

/**
 * An Olm message: its type (0 pre-key, 1 normal) and base64 body.
 */
export class OlmEncrypted {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    body: string;
    message_type: number;
}

/**
 * An Olm session between two devices.
 */
export class Session {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    decrypt(message_type: number, body: string): string;
    encrypt(plaintext: string): OlmEncrypted;
    static from_pickle(pickle: string, key: Uint8Array | number[]): Session;
    pickle(key: Uint8Array | number[]): string;
    readonly session_id: string;
}

/**
 * SHA-256 of a UTF-8 string, unpadded base64: commitments in the device-verification exchange.
 */
export function sha256_base64(message: string): string;

/**
 * The short code two of your devices both show before one shares your message history with the other: the first
 * 4 bytes of SHA-256(`input`) as a number below 10^8, as "1234 5678". `input` is the canonical verification string
 * (README "Verifying a new device").
 */
export function verification_code(input: string): string;

/**
 * Checks an Ed25519 signature (another device's identity keys, one-time keys).
 */
export function verify_ed25519(public_key: string, message: string, signature: string): boolean;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_account_free: (a: number, b: number) => void;
    readonly __wbg_get_groupdecrypted_message_index: (a: number) => number;
    readonly __wbg_get_groupdecrypted_plaintext: (a: number) => [number, number];
    readonly __wbg_get_olmencrypted_body: (a: number) => [number, number];
    readonly __wbg_get_olmencrypted_message_type: (a: number) => number;
    readonly __wbg_groupdecrypted_free: (a: number, b: number) => void;
    readonly __wbg_groupsession_free: (a: number, b: number) => void;
    readonly __wbg_inboundgroupsession_free: (a: number, b: number) => void;
    readonly __wbg_inboundsession_free: (a: number, b: number) => void;
    readonly __wbg_olmencrypted_free: (a: number, b: number) => void;
    readonly __wbg_session_free: (a: number, b: number) => void;
    readonly __wbg_set_groupdecrypted_message_index: (a: number, b: number) => void;
    readonly __wbg_set_groupdecrypted_plaintext: (a: number, b: number, c: number) => void;
    readonly __wbg_set_olmencrypted_body: (a: number, b: number, c: number) => void;
    readonly __wbg_set_olmencrypted_message_type: (a: number, b: number) => void;
    readonly account_create_inbound_session: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly account_create_outbound_session: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly account_curve25519: (a: number) => [number, number];
    readonly account_ed25519: (a: number) => [number, number];
    readonly account_fallback_key: (a: number) => [number, number, number];
    readonly account_from_pickle: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly account_generate_fallback_key: (a: number) => void;
    readonly account_generate_one_time_keys: (a: number, b: number) => void;
    readonly account_mark_keys_as_published: (a: number) => void;
    readonly account_max_one_time_keys: (a: number) => number;
    readonly account_new: () => number;
    readonly account_one_time_keys: (a: number) => [number, number, number];
    readonly account_pickle: (a: number, b: number, c: number) => [number, number, number, number];
    readonly account_sign: (a: number, b: number, c: number) => [number, number];
    readonly groupsession_encrypt: (a: number, b: number, c: number) => [number, number];
    readonly groupsession_from_pickle: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly groupsession_message_index: (a: number) => number;
    readonly groupsession_new: () => number;
    readonly groupsession_pickle: (a: number, b: number, c: number) => [number, number, number, number];
    readonly groupsession_session_id: (a: number) => [number, number];
    readonly groupsession_session_key: (a: number) => [number, number];
    readonly inboundgroupsession_decrypt: (a: number, b: number, c: number) => [number, number, number];
    readonly inboundgroupsession_export: (a: number) => [number, number];
    readonly inboundgroupsession_first_known_index: (a: number) => number;
    readonly inboundgroupsession_from_pickle: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly inboundgroupsession_import: (a: number, b: number) => [number, number, number];
    readonly inboundgroupsession_new: (a: number, b: number) => [number, number, number];
    readonly inboundgroupsession_pickle: (a: number, b: number, c: number) => [number, number, number, number];
    readonly inboundgroupsession_session_id: (a: number) => [number, number];
    readonly inboundsession_plaintext: (a: number) => [number, number];
    readonly inboundsession_take_session: (a: number) => [number, number, number];
    readonly session_decrypt: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly session_encrypt: (a: number, b: number, c: number) => [number, number, number];
    readonly session_from_pickle: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly session_pickle: (a: number, b: number, c: number) => [number, number, number, number];
    readonly session_session_id: (a: number) => [number, number];
    readonly sha256_base64: (a: number, b: number) => [number, number];
    readonly verification_code: (a: number, b: number) => [number, number];
    readonly verify_ed25519: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
