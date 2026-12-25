import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { PasskeyErrors } from '@common/libs/passkey';

const source = join(__dirname, '../PasskeyErrors.java');
const probe = join(__dirname, 'PasskeyErrorsProbe.java');

const CREATE_DOM = 'androidx.credentials.TYPE_CREATE_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.';
const GET_DOM = 'androidx.credentials.TYPE_GET_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.';

const domErrors = (prefix: string) => [
    `${prefix}TYPE_SECURITY_ERROR -> DOMAIN_NOT_ASSOCIATED`,
    `${prefix}TYPE_NOT_ALLOWED_ERROR -> CANCELLED`,
    `${prefix}TYPE_ABORT_ERROR -> CANCELLED`,
    `${prefix}TYPE_INVALID_STATE_ERROR -> CREDENTIAL_EXCLUDED`,
    `${prefix}TYPE_NOT_SUPPORTED_ERROR -> NOT_SUPPORTED`,
    `${prefix}TYPE_DATA_ERROR -> INVALID_OPTIONS`,
    `${prefix}TYPE_ENCODING_ERROR -> INVALID_OPTIONS`,
    `${prefix}TYPE_SYNTAX_ERROR -> INVALID_OPTIONS`,
    `${prefix}TYPE_CONSTRAINT_ERROR -> INVALID_OPTIONS`,
    `${prefix}TYPE_TIMEOUT_ERROR -> FAILED`,
    `${prefix}TYPE_NETWORK_ERROR -> FAILED`,
    `${prefix}TYPE_UNKNOWN_ERROR -> FAILED`,
];

describe('Android passkey error values', () => {
    it('gives one error value for every Credential Manager exception type and message', () => {
        const dir = mkdtempSync(join(tmpdir(), 'passkey-errors-'));
        execFileSync('javac', ['-d', dir, source, probe], { encoding: 'utf8' });
        const out = execFileSync('java', ['-cp', dir, 'libs.security.authentication.Passkey.PasskeyErrorsProbe'], {
            encoding: 'utf8',
        });

        expect(out.trim().split('\n')).toEqual([
            'null -> FAILED',
            ' -> FAILED',
            'android.credentials.CreateCredentialException.TYPE_USER_CANCELED -> CANCELLED',
            'android.credentials.CreateCredentialException.TYPE_INTERRUPTED -> FAILED',
            'android.credentials.CreateCredentialException.TYPE_NO_CREATE_OPTIONS -> NOT_CONFIGURED',
            'android.credentials.CreateCredentialException.TYPE_UNKNOWN -> FAILED',
            'androidx.credentials.TYPE_CREATE_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION -> NOT_CONFIGURED',
            'androidx.credentials.TYPE_CREATE_CREDENTIAL_UNSUPPORTED_EXCEPTION -> NOT_SUPPORTED',
            'android.credentials.GetCredentialException.TYPE_USER_CANCELED -> CANCELLED',
            'android.credentials.GetCredentialException.TYPE_INTERRUPTED -> FAILED',
            'android.credentials.GetCredentialException.TYPE_NO_CREDENTIAL -> NO_CREDENTIAL',
            'android.credentials.GetCredentialException.TYPE_UNKNOWN -> FAILED',
            'androidx.credentials.TYPE_GET_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION -> NOT_CONFIGURED',
            'androidx.credentials.TYPE_GET_CREDENTIAL_UNSUPPORTED_EXCEPTION -> NOT_SUPPORTED',
            ...domErrors(CREATE_DOM),
            ...domErrors(GET_DOM),
            `${CREATE_DOM}TYPE_DATA_ERROR + [50152] RP ID cannot be validated. -> DOMAIN_NOT_ASSOCIATED`,
            `${GET_DOM}TYPE_DATA_ERROR + RP ID cannot be validated -> DOMAIN_NOT_ASSOCIATED`,
            `${CREATE_DOM}TYPE_DATA_ERROR + Invalid JSON for the request -> INVALID_OPTIONS`,
            `${CREATE_DOM}TYPE_DATA_ERROR + null -> INVALID_OPTIONS`,
            `${CREATE_DOM}TYPE_SECURITY_ERROR + The incoming request cannot be validated -> DOMAIN_NOT_ASSOCIATED`,
            `${CREATE_DOM}TYPE_NOT_ALLOWED_ERROR + RP ID cannot be validated -> CANCELLED`,
            'android.credentials.CreateCredentialException.TYPE_USER_CANCELED + RP ID cannot be validated -> CANCELLED',
            'null + RP ID cannot be validated -> FAILED',
            'TYPE_USER_CANCELED -> FAILED',
            'android.credentials.GetCredentialException.TYPE_USER_CANCELED_NOT -> FAILED',
        ]);
    });

    it('has the same error values as the JS wrapper', () => {
        const java = readFileSync(source, 'utf8');
        const values = [...java.matchAll(/public static final String (\w+) = "(\w+)";/g)].map((match) => match[2]);
        expect(values.sort()).toEqual(Object.values(PasskeyErrors).sort());
    });
});
