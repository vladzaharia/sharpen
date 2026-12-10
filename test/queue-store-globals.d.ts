// Pulled in only by tests that import the offline queue, so no other test sees these names.
// The offline queue's IndexedDB store compiles under the Workers types, where these browser names do not exist.
// Tests that import the queue controller use the memory store, so loose shapes are enough.
type IDBDatabase = any;
type IDBObjectStore = any;
type IDBTransactionMode = "readonly" | "readwrite";
type IDBValidKey = string | number;
declare const indexedDB: any;
