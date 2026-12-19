/**
 * tagit/rtl-logical-styles — spec §4.3 rule 2.
 * Bans physical direction style keys so layouts mirror correctly in Hebrew RTL:
 *   marginLeft/Right → marginStart/End, paddingLeft/Right → paddingStart/End, left/right → start/end, …
 *
 * Margin/padding/border physical keys are reported anywhere (they only exist in styles).
 * Bare `left` / `right` are reported only in a style context (StyleSheet.create, a `style`/`*Style`
 * JSX prop, or an object typed/named as a style), because `hitSlop={{ left: 8 }}` etc. are legitimate.
 */
'use strict';

const ALWAYS = new Map([
  ['marginLeft', 'marginStart'],
  ['marginRight', 'marginEnd'],
  ['paddingLeft', 'paddingStart'],
  ['paddingRight', 'paddingEnd'],
  ['borderLeftWidth', 'borderStartWidth'],
  ['borderRightWidth', 'borderEndWidth'],
  ['borderLeftColor', 'borderStartColor'],
  ['borderRightColor', 'borderEndColor'],
  ['borderTopLeftRadius', 'borderTopStartRadius'],
  ['borderTopRightRadius', 'borderTopEndRadius'],
  ['borderBottomLeftRadius', 'borderBottomStartRadius'],
  ['borderBottomRightRadius', 'borderBottomEndRadius'],
]);
const STYLE_ONLY = new Map([
  ['left', 'start'],
  ['right', 'end'],
]);

function keyName(prop) {
  if (prop.computed) return prop.key.type === 'Literal' ? String(prop.key.value) : null;
  if (prop.key.type === 'Identifier') return prop.key.name;
  if (prop.key.type === 'Literal') return String(prop.key.value);
  return null;
}

function isStyleSheetCreate(node) {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' &&
    node.callee.object.name === 'StyleSheet' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'create'
  );
}

const STYLE_NAME = /(^style$|Style$|^styles?$|Styles$)/;

function inStyleContext(node) {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (isStyleSheetCreate(cur)) return true;
    if (cur.type === 'JSXAttribute') return cur.name.type === 'JSXIdentifier' && STYLE_NAME.test(cur.name.name);
    if (cur.type === 'VariableDeclarator' && cur.id.type === 'Identifier') {
      if (STYLE_NAME.test(cur.id.name)) return true;
      const ann = cur.id.typeAnnotation && cur.id.typeAnnotation.typeAnnotation;
      if (ann && ann.type === 'TSTypeReference' && ann.typeName.type === 'Identifier' && /Style$/.test(ann.typeName.name)) return true;
      return false;
    }
    if (cur.type === 'Property' && cur.parent && cur.parent.type === 'ObjectExpression') {
      const k = keyName(cur);
      if (k && STYLE_NAME.test(k)) return true;
    }
    if (cur.type === 'FunctionDeclaration' || cur.type === 'Program') return false;
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Use logical (start/end) style properties instead of physical left/right (RTL support)' },
    messages: {
      physical: 'Use `{{logical}}` instead of `{{physical}}` (logical properties keep Hebrew RTL layouts correct).',
    },
    schema: [],
  },
  create(context) {
    return {
      Property(node) {
        if (!node.parent || node.parent.type !== 'ObjectExpression') return;
        const name = keyName(node);
        if (!name) return;
        if (ALWAYS.has(name)) {
          context.report({ node: node.key, messageId: 'physical', data: { physical: name, logical: ALWAYS.get(name) } });
        } else if (STYLE_ONLY.has(name) && inStyleContext(node)) {
          context.report({ node: node.key, messageId: 'physical', data: { physical: name, logical: STYLE_ONLY.get(name) } });
        }
      },
    };
  },
};
