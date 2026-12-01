/*
 * Has no imports so any module can use it without an import cycle (rpc/dial imports app/, which
 * imports the access token provider transport).
 */
export const cloneHeaders = (headers: HeadersInit | undefined): Headers => {
  const cloned = new Headers();
  if (headers !== undefined) {
    if (Array.isArray(headers)) {
      for (const [key, value] of headers) {
        cloned.append(key, value);
      }
    } else if ('forEach' in headers) {
      if (typeof headers.forEach === 'function') {
        headers.forEach((value, key) => {
          cloned.append(key, value);
        });
      }
    } else {
      for (const [key, value] of Object.entries<string>(headers)) {
        cloned.append(key, value);
      }
    }
  }
  return cloned;
};
