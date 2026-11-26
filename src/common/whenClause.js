/**
 * Evaluates the `when` clauses used by `contributes.menus` for tree items.
 *
 * The connection list is a webview, so VS Code no longer draws the item context menu:
 * the manifest stays the single source of truth and the extension asks this module which
 * entries apply to a node's `contextValue`. Only the subset that appears in
 * `view/item/context` is supported: comparisons against `viewItem`, `&&`, `||`, `!` and
 * parentheses. Anything unrecognised evaluates to false rather than throwing, so a typo
 * in the manifest hides one menu entry instead of breaking the panel.
 */

// the value may be quoted, a /regex/ or a bare word, which is how the manifest writes
// the common case: viewItem == connection
const CONDITION = /^(viewItem|view)\s*(==|!=|=~|!~)\s*(?:'([^']*)'|\/(.+)\/|([\w.$-]+))$/;

function tokenize(text) {
    const tokens = [];
    let index = 0;
    while (index < text.length) {
        const char = text[index];
        if (/\s/.test(char)) {
            index++;
            continue;
        }
        if (text.startsWith('&&', index) || text.startsWith('||', index)) {
            tokens.push({ type: 'op', value: text.slice(index, index + 2) });
            index += 2;
            continue;
        }
        if (char === '!' && text[index + 1] !== '=') {
            tokens.push({ type: 'not' });
            index++;
            continue;
        }
        if (char === '(' || char === ')') {
            tokens.push({ type: char });
            index++;
            continue;
        }
        // a condition runs until the next top level operator or parenthesis
        let end = index;
        let inString = false;
        let inRegex = false;
        while (end < text.length) {
            const current = text[end];
            if (inString) {
                if (current === "'") inString = false;
            } else if (inRegex) {
                if (current === '/') inRegex = false;
            } else if (current === "'") {
                inString = true;
            } else if (current === '/') {
                inRegex = true;
            } else if (current === '(' || current === ')' || text.startsWith('&&', end) || text.startsWith('||', end)) {
                break;
            }
            end++;
        }
        const condition = text.slice(index, end).trim();
        if (!condition) {
            return null;
        }
        tokens.push({ type: 'condition', value: condition });
        index = end;
    }
    return tokens;
}

function matchCondition(condition, context) {
    const parsed = CONDITION.exec(condition);
    if (!parsed) {
        return false;
    }
    const [, variable, operator, quoted, regex, bare] = parsed;
    const actual = context[variable];
    if (actual === undefined) {
        return false;
    }
    if (operator === '=~' || operator === '!~') {
        let pattern;
        try {
            pattern = new RegExp(regex);
        } catch (error) {
            return false;
        }
        const hit = pattern.test(actual);
        return operator === '=~' ? hit : !hit;
    }
    const expected = quoted ?? bare;
    return operator === '==' ? actual === expected : actual !== expected;
}

/**
 * @param {string} clause the `when` value from the manifest
 * @param {{viewItem?: string, view?: string}} context
 * @returns {boolean}
 */
function evaluateWhen(clause, context = {}) {
    if (!clause || !clause.trim()) {
        return true;
    }
    const tokens = tokenize(clause);
    if (!tokens || !tokens.length) {
        return false;
    }
    let position = 0;

    const peek = () => tokens[position];
    const take = () => tokens[position++];

    const parseOr = () => {
        let value = parseAnd();
        while (peek() && peek().type === 'op' && peek().value === '||') {
            take();
            const right = parseAnd();
            value = value || right;
        }
        return value;
    };

    const parseAnd = () => {
        let value = parseUnary();
        while (peek() && peek().type === 'op' && peek().value === '&&') {
            take();
            const right = parseUnary();
            value = value && right;
        }
        return value;
    };

    const parseUnary = () => {
        const token = peek();
        if (!token) {
            return false;
        }
        if (token.type === 'not') {
            take();
            return !parseUnary();
        }
        if (token.type === '(') {
            take();
            const value = parseOr();
            if (peek() && peek().type === ')') {
                take();
            }
            return value;
        }
        if (token.type === 'condition') {
            take();
            return matchCondition(token.value, context);
        }
        // an operator where a value belongs: give up on this clause
        return false;
    };

    const result = parseOr();
    return position === tokens.length ? result : false;
}

module.exports = { evaluateWhen };
