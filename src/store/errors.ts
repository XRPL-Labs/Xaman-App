/**
 * Datastore errors
 */

const DATASTORE_NEWER_THAN_CODE = 'DATASTORE_NEWER_THAN_CODE';

/**
 * The datastore file has a higher schema version than the code that runs. A newer version of the app wrote it:
 * an over-the-air update that is not on this device any more, or a newer build before this one. This code can not
 * read that file, and nothing may open, migrate, change or delete it: a version of the app that knows the schema
 * opens it again with all its data.
 */
export class DatastoreNewerThanCodeError extends Error {
    readonly code = DATASTORE_NEWER_THAN_CODE;
    readonly fileSchemaVersion: number;
    readonly codeSchemaVersion: number;

    constructor(fileSchemaVersion: number, codeSchemaVersion: number) {
        super(
            `The datastore has schema version ${fileSchemaVersion}, this version of the app knows up to ` +
                `${codeSchemaVersion}: a newer version of the app is needed to open it`,
        );
        this.name = 'DatastoreNewerThanCodeError';
        this.fileSchemaVersion = fileSchemaVersion;
        this.codeSchemaVersion = codeSchemaVersion;
    }
}

// by its code, not by its class: the answer must not depend on how the class is compiled
export const isDatastoreNewerThanCodeError = (error: unknown): error is DatastoreNewerThanCodeError => {
    return !!error && typeof error === 'object' && (error as any).code === DATASTORE_NEWER_THAN_CODE;
};
