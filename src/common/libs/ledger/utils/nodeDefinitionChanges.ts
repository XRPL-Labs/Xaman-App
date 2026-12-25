import type { XrplDefinitions } from 'xrpl-accountlib';

// The node comparison records changed names on the definitions snapshot used for signing.
export function nodeDefinitionChanges(definitions?: XrplDefinitions) {
    return (definitions as any)?.rawDefinitions?.__xamanChangedNames;
}
