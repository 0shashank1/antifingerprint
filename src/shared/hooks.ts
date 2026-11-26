/**
 * Shared hooking & anti-detection utilities for Farble.
 *
 * - Patches Function.prototype.toString so hooked functions return "[native code]"
 * - Uses Proxy wrappers preserving name, length, prototype chain, and descriptors
 * - Sanitizes Error.prototype.stack to strip extension frames
 * - Provides iframe contentWindow/contentDocument race protection
 */

const nativeToStringMap = new WeakMap<Function, string>();
const originalToString = Function.prototype.toString;
let toStringPatched = false;
let stackSanitizerInstalled = false;

/**
 * Patch Function.prototype.toString so hooked functions return native code strings.
 */
export function patchToString(): void {
  if (toStringPatched) return;
  toStringPatched = true;

  const hookedToString = new Proxy(originalToString, {
    apply(target, thisArg, args) {
      if (typeof thisArg === 'function') {
        const override = nativeToStringMap.get(thisArg);
        if (override !== undefined) return override;
      }
      return Reflect.apply(target, thisArg, args);
    },
  });

  nativeToStringMap.set(hookedToString, 'function toString() { [native code] }');

  Object.defineProperty(Function.prototype, 'toString', {
    value: hookedToString,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

/**
 * Register a function so Function.prototype.toString returns a native-looking string.
 */
export function registerNativeFunction(fn: Function, displayName: string): void {
  nativeToStringMap.set(fn, `function ${displayName}() { [native code] }`);
}

/**
 * Strip extension frames from an Error's stack trace string.
 */
export function cleanStackString(stack: string): string {
  return stack
    .split('\n')
    .filter(
      (line) =>
        !line.includes('moz-extension://') &&
        !line.includes('chrome-extension://') &&
        !line.includes('__farble')
    )
    .join('\n');
}

/**
 * Sanitize an Error instance's stack trace in place.
 */
export function sanitizeErrorStack<T>(err: T): T {
  if (err && typeof err === 'object' && 'stack' in err) {
    try {
      const stack = (err as Error).stack;
      if (typeof stack === 'string') {
        (err as Error).stack = cleanStackString(stack);
      }
    } catch {
      // Non-writable stack property — ignore
    }
  }
  return err;
}

/**
 * Install global Error.prototype.stack sanitizer so any thrown/inspected stack
 * omits extension frames.
 */
export function installStackSanitizer(): void {
  if (stackSanitizerInstalled) return;
  stackSanitizerInstalled = true;

  try {
    const desc = Object.getOwnPropertyDescriptor(Error.prototype, 'stack');
    if (desc && desc.get && desc.configurable) {
      const origGet = desc.get;
      const origSet = desc.set;
      const sanitizedGet = new Proxy(origGet, {
        apply(target, thisArg, args) {
          const val = Reflect.apply(target, thisArg, args);
          return typeof val === 'string' ? cleanStackString(val) : val;
        },
      });
      registerNativeFunction(sanitizedGet, 'get stack');
      Object.defineProperty(Error.prototype, 'stack', {
        get: sanitizedGet,
        set: origSet,
        enumerable: desc.enumerable,
        configurable: true,
      });
    }
  } catch {
    // Some JS runtimes lock Error.prototype.stack
  }
}

/**
 * Hook a method on an object/prototype using a Proxy around the original function.
 * Preserves name, length, prototype, property descriptor flags, and native toString.
 */
export function hookMethod<T extends object>(
  proto: T,
  methodName: string,
  wrapper: (original: Function, thisArg: any, args: any[]) => any
): Function {
  if (!proto) return function () {};
  const descriptor = Object.getOwnPropertyDescriptor(proto, methodName);
  if (!descriptor || typeof descriptor.value !== 'function') {
    return function () {};
  }

  const original = descriptor.value as Function;
  const hooked = new Proxy(original, {
    apply(target, thisArg, args) {
      try {
        const res = wrapper(target, thisArg, args);
        if (res && typeof (res as Promise<any>).catch === 'function') {
          return (res as Promise<any>).catch((err: unknown) => {
            throw sanitizeErrorStack(err);
          });
        }
        return res;
      } catch (err) {
        throw sanitizeErrorStack(err);
      }
    },
  });

  registerNativeFunction(hooked, original.name || methodName);

  Object.defineProperty(proto, methodName, {
    value: hooked,
    writable: descriptor.writable ?? true,
    configurable: descriptor.configurable ?? true,
    enumerable: descriptor.enumerable ?? false,
  });

  return original;
}

/**
 * Hook a constructor (like Worker / SharedWorker) using a Proxy with a construct trap.
 */
export function hookConstructor<T extends object>(
  targetObj: T,
  ctorName: string,
  constructHandler: (OriginalCtor: any, args: any[], newTarget: any) => object
): void {
  const descriptor = Object.getOwnPropertyDescriptor(targetObj, ctorName);
  if (!descriptor || typeof descriptor.value !== 'function') return;

  const OriginalCtor = descriptor.value;
  const hooked = new Proxy(OriginalCtor, {
    construct(target, args, newTarget) {
      try {
        return constructHandler(target, args, newTarget);
      } catch (err) {
        throw sanitizeErrorStack(err);
      }
    },
  });

  registerNativeFunction(hooked, OriginalCtor.name || ctorName);

  Object.defineProperty(targetObj, ctorName, {
    value: hooked,
    writable: descriptor.writable ?? true,
    configurable: descriptor.configurable ?? true,
    enumerable: descriptor.enumerable ?? false,
  });
}

/**
 * Hook a getter property on an object or prototype.
 */
export function hookGetter<T extends object>(
  obj: T,
  propName: string,
  wrapper: (originalGetter: (() => any) | undefined, thisArg: any) => any
): void {
  if (!obj) return;
  const descriptor =
    Object.getOwnPropertyDescriptor(obj, propName) ||
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(obj) || {}, propName);
  const originalGet = descriptor?.get;

  const baseGet = originalGet || function (this: any) { return undefined; };
  const hookedGet = new Proxy(baseGet, {
    apply(target, thisArg) {
      try {
        return wrapper(originalGet, thisArg);
      } catch (err) {
        throw sanitizeErrorStack(err);
      }
    },
  });

  if (!originalGet) {
    try {
      Object.defineProperty(baseGet, 'name', { value: `get ${propName}`, configurable: true });
    } catch {
      // ignore
    }
  }
  registerNativeFunction(hookedGet, `get ${propName}`);

  Object.defineProperty(obj, propName, {
    get: hookedGet,
    set: descriptor?.set,
    configurable: descriptor?.configurable ?? true,
    enumerable: descriptor?.enumerable ?? true,
  });
}

/**
 * Override a property with a fixed value via a native-looking getter.
 */
export function hookProperty<T extends object>(
  obj: T,
  propName: string,
  value: any
): void {
  hookGetter(obj, propName, () => value);
}

export function seededShuffle<T>(arr: T[], prng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(prng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function seededPick<T>(arr: readonly T[], prng: () => number): T {
  return arr[Math.floor(prng() * arr.length)];
}

export function nearestPow2(n: number): number {
  if (n <= 0) return 1;
  let p = 1;
  while (p < n) p <<= 1;
  const lower = p >> 1;
  return n - lower < p - n ? lower : p;
}
