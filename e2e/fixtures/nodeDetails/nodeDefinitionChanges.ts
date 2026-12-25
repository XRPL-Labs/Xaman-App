import type { XrplDefinitions } from 'xrpl-accountlib';

// Installed only in simulator/emulator build copies. InvoiceID exercises the warning
// without changing any serialization codes, signing bytes or network definitions.
export function nodeDefinitionChanges(definitions?: XrplDefinitions) {
    const changes = (definitions as any)?.rawDefinitions?.__xamanChangedNames;
    return { ...changes, fields: [...(changes?.fields ?? []), 'InvoiceID'] };
}
