// Runtime subset used by the bundled tools. Keep the backend authoritative
// for permissions, revisions, relationships and business constraints.
export function validate(schema, value, path = 'arguments') {
  function invalid(reason) {
    throw new Error(path + ' — ' + reason);
  }
  if (schema === false) invalid('лишнее поле');
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const types = [schema.type].flat();
  if (schema.type && !types.includes(type) && !(types.includes('integer') && Number.isSafeInteger(value))) {
    invalid('ожидается ' + types.join(' / '));
  }
  if (schema.enum && !schema.enum.includes(value)) invalid('недопустимое значение');
  if (Object.hasOwn(schema, 'const') && value !== schema.const) invalid('недопустимое значение');
  if (schema.anyOf || schema.oneOf) {
    const count = (schema.anyOf || schema.oneOf).filter((option) => {
      try {
        validate(option, value, path);
        return true;
      } catch {
        return false;
      }
    }).length;
    if (!count || (schema.oneOf && count !== 1)) invalid('проверьте сочетание полей');
  }
  if (type === 'number' && (!Number.isFinite(value) || value < schema.minimum || value > schema.maximum))
    invalid('число вне диапазона');
  if (type === 'string') {
    const length = /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(value) ? Array.from(value).length : value.length;
    if (length < schema.minLength || length > schema.maxLength) invalid('проверьте длину текста');
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) invalid('неверный формат');
  }
  if (type === 'array') {
    if (value.length < schema.minItems || value.length > schema.maxItems)
      invalid('проверьте число элементов');
    if (schema.uniqueItems && new Set(value.map((item) => JSON.stringify(item))).size !== value.length)
      invalid('повтор элемента');
    value.forEach((item, index) => validate(schema.items ?? true, item, path + '[' + index + ']'));
  }
  if (type === 'object') {
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) invalid('укажите ' + key);
    for (const [key, item] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) invalid('недопустимый ключ');
      const child = Object.hasOwn(schema.properties || {}, key)
        ? schema.properties[key]
        : schema.additionalProperties;
      validate(child ?? true, item, path + '.' + key);
    }
  }
}
