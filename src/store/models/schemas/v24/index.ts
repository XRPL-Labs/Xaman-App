import { schemas as v23Schemas } from '@store/models/schemas/v23';

// ~ MODIFIED
import CoreSchema from '@store/models/schemas/v24/core';

// = NOT CHANGED
const {
    CurrencySchema,
    ContactSchema,
    NodeSchema,
    ProfileSchema,
    AccountSchema,
    TrustLineSchema,
    AccountDetailsSchema,
    NetworkSchema,
    AmmPairSchema,
    UserInteractionSchema,
} = v23Schemas;

/* Exports ==================================================================== */
export const schemaVersion = 24;

export const migration = (oldRealm: Realm, newRealm: Realm) => {
    [CoreSchema].forEach((entry) => {
        if (typeof entry.migration !== 'function') {
            throw new Error(`migration method is required for schema ${entry.schema.name}`);
        }

        entry.migration(oldRealm, newRealm);
    });
};

export const schemas = {
    ContactSchema,
    CurrencySchema,
    ProfileSchema,
    NetworkSchema,
    NodeSchema,
    CoreSchema,
    AccountSchema,
    AccountDetailsSchema,
    TrustLineSchema,
    AmmPairSchema,
    UserInteractionSchema,
};
