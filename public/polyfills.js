(function () {
  var g = typeof globalThis !== 'undefined' ? globalThis : self;

  if (typeof g.Iterator === 'undefined') {
    var IteratorCtor = function Iterator() {};
    var proto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
    if (proto && typeof proto === 'object') {
      IteratorCtor.prototype = proto;
    } else {
      IteratorCtor.prototype = {
        [Symbol.iterator]: function () {
          return this;
        },
      };
    }
    IteratorCtor.from = function (iterable) {
      if (iterable && typeof iterable[Symbol.iterator] === 'function') {
        return iterable[Symbol.iterator]();
      }
      return iterable;
    };
    g.Iterator = IteratorCtor;
  }

  if (g.Iterator && g.Iterator.prototype) {
    if (typeof g.Iterator.prototype.join !== 'function') {
      g.Iterator.prototype.join = function (sep) {
        return Array.from(this).join(sep);
      };
    }
    if (typeof g.Iterator.prototype.toArray !== 'function') {
      g.Iterator.prototype.toArray = function () {
        return Array.from(this);
      };
    }
    if (typeof g.Iterator.prototype.map !== 'function') {
      g.Iterator.prototype.map = function* (fn) {
        var idx = 0;
        for (var v of this) yield fn(v, idx++);
      };
    }
    if (typeof g.Iterator.prototype.filter !== 'function') {
      g.Iterator.prototype.filter = function* (fn) {
        var idx = 0;
        for (var v of this) {
          if (fn(v, idx++)) yield v;
        }
      };
    }
  }

  if (typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function () {
      var resolve, reject;
      var promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      return { promise: promise, resolve: resolve, reject: reject };
    };
  }

  if (typeof Promise.try !== 'function') {
    Promise.try = function (fn) {
      var args = Array.prototype.slice.call(arguments, 1);
      return new Promise(function (resolve) {
        resolve(fn.apply(undefined, args));
      });
    };
  }

  if (typeof ReadableStream !== 'undefined' && ReadableStream.prototype && typeof ReadableStream.prototype[Symbol.asyncIterator] !== 'function') {
    ReadableStream.prototype[Symbol.asyncIterator] = async function* () {
      var reader = this.getReader();
      try {
        while (true) {
          var step = await reader.read();
          if (step.done) return;
          yield step.value;
        }
      } finally {
        reader.releaseLock();
      }
    };
  }

  if (typeof URL !== 'undefined' && typeof URL.canParse !== 'function') {
    URL.canParse = function (url, base) {
      try {
        new URL(url, base);
        return true;
      } catch (_e) {
        return false;
      }
    };
  }

  if (typeof Uint8Array !== 'undefined') {
    if (typeof Uint8Array.fromBase64 !== 'function') {
      Uint8Array.fromBase64 = function (b64) {
        var clean = String(b64).replace(/[\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
        var bin = g.atob(clean);
        var out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      };
    }
    if (typeof Uint8Array.prototype.toBase64 !== 'function') {
      Uint8Array.prototype.toBase64 = function () {
        var chunks = [];
        for (var i = 0; i < this.length; i += 8192) {
          chunks.push(String.fromCharCode.apply(null, Array.prototype.slice.call(this, i, i + 8192)));
        }
        return g.btoa(chunks.join(''));
      };
    }
    if (typeof Uint8Array.fromHex !== 'function') {
      Uint8Array.fromHex = function (hex) {
        var s = String(hex);
        var out = new Uint8Array(s.length >> 1);
        for (var i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
        return out;
      };
    }
    if (typeof Uint8Array.prototype.toHex !== 'function') {
      Uint8Array.prototype.toHex = function () {
        var out = '';
        for (var i = 0; i < this.length; i++) out += this[i].toString(16).padStart(2, '0');
        return out;
      };
    }
  }

  if (typeof Set !== 'undefined' && Set.prototype) {
    if (typeof Set.prototype.intersection !== 'function') {
      Set.prototype.intersection = function (other) {
        var out = new Set();
        var otherSet = other instanceof Set ? other : new Set(Array.from(other));
        for (var v of this) {
          if (otherSet.has(v)) out.add(v);
        }
        return out;
      };
    }
    if (typeof Set.prototype.union !== 'function') {
      Set.prototype.union = function (other) {
        var out = new Set(this);
        for (var v of other) out.add(v);
        return out;
      };
    }
    if (typeof Set.prototype.difference !== 'function') {
      Set.prototype.difference = function (other) {
        var out = new Set(this);
        for (var v of other) out.delete(v);
        return out;
      };
    }
    if (typeof Set.prototype.symmetricDifference !== 'function') {
      Set.prototype.symmetricDifference = function (other) {
        var out = new Set(this);
        for (var v of other) {
          if (out.has(v)) out.delete(v);
          else out.add(v);
        }
        return out;
      };
    }
    if (typeof Set.prototype.isSubsetOf !== 'function') {
      Set.prototype.isSubsetOf = function (other) {
        var otherSet = other instanceof Set ? other : new Set(Array.from(other));
        for (var v of this) {
          if (!otherSet.has(v)) return false;
        }
        return true;
      };
    }
    if (typeof Set.prototype.isSupersetOf !== 'function') {
      Set.prototype.isSupersetOf = function (other) {
        for (var v of other) {
          if (!this.has(v)) return false;
        }
        return true;
      };
    }
    if (typeof Set.prototype.isDisjointFrom !== 'function') {
      Set.prototype.isDisjointFrom = function (other) {
        for (var v of other) {
          if (this.has(v)) return false;
        }
        return true;
      };
    }
  }

  if (typeof Map.prototype.getOrInsert !== 'function') {
    Map.prototype.getOrInsert = function (key, defaultValue) {
      if (this.has(key)) return this.get(key);
      this.set(key, defaultValue);
      return defaultValue;
    };
  }

  if (typeof Map.prototype.getOrInsertComputed !== 'function') {
    Map.prototype.getOrInsertComputed = function (key, callback) {
      if (this.has(key)) return this.get(key);
      var val = callback(key);
      this.set(key, val);
      return val;
    };
  }

  if (typeof WeakMap !== 'undefined') {
    if (typeof WeakMap.prototype.getOrInsert !== 'function') {
      WeakMap.prototype.getOrInsert = function (key, defaultValue) {
        if (this.has(key)) return this.get(key);
        this.set(key, defaultValue);
        return defaultValue;
      };
    }
    if (typeof WeakMap.prototype.getOrInsertComputed !== 'function') {
      WeakMap.prototype.getOrInsertComputed = function (key, callback) {
        if (this.has(key)) return this.get(key);
        var val = callback(key);
        this.set(key, val);
        return val;
      };
    }
  }
})();
