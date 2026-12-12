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
