/**
 * An overlay is closed by its own id. A call with no id closes "the newest overlay", and that can be
 * another overlay than the caller means (one that came after it). So no code of the app closes an
 * overlay without an id: not as a call (`Navigator.dismissOverlay()`), and not as a function that is
 * passed on (`onSlideDown={Navigator.dismissOverlay}`, which a search for the call does not find).
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '../../..');

const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            return name === '__tests__' || name === '__mocks__' ? [] : sources(path);
        }
        return /\.tsx?$/.test(name) ? [path] : [];
    });

describe('overlays are closed by their own id', () => {
    it('no call with no id and no reference to the function, in all of src', () => {
        const found: string[] = [];
        sources(SRC).forEach((file) => {
            readFileSync(file, 'utf8')
                .split('\n')
                .forEach((line, index) => {
                    // the call with nothing between the brackets, or the name with no call at all
                    const noId = /Navigator\.dismissOverlay\(\s*\)/.test(line);
                    const reference = /Navigator\.dismissOverlay(?![\w(])/.test(line);
                    if (noId || reference) {
                        found.push(`${relative(SRC, file)}:${index + 1}: ${line.trim()}`);
                    }
                });
        });
        expect(found).toEqual([]);
    });
});
