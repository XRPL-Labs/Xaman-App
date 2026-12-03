/* eslint-disable */

// Native modules
import { NativeModules } from 'react-native';

// no imports of its own: it loads no library before the override below is in place
import { createGetRandomValues } from '@common/libs/randomValues';

const { CryptoModule } = NativeModules;

global.Buffer = require('buffer').Buffer;
global.process = require('process');

global.process.env.NODE_ENV = __DEV__ ? 'development' : 'production';

/* Global crypto ==================================================================== */
// @ts-ignore
if (!window.crypto) {
    // @ts-ignore
    window.crypto = {};
}

// set getRandomValues with native module for security purpose: every byte comes from the native secure
// generator, the whole array is filled, and an answer that is not valid throws (see randomValues.ts)
// @ts-ignore
window.crypto.getRandomValues = createGetRandomValues((length: number) => CryptoModule.randomKeySync(length));
