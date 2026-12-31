import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';
import { isDuplicateAacFill } from '../src/shared/douyu/aac';

const packageRequire = createRequire(import.meta.url);
const entry = '\0douyu:mpegts';
const aacSample =
  'var p=this._timestampBase+a,g={unit:h.data,length:h.data.byteLength,dts:p,pts:p};';

// mpegts.js 1.8.2 从模块函数的源码构造 Worker。判断必须位于解封装模块内，
// 才能在 Worker 和回退到主线程时都先于重封装器的音频计时执行。
export function mpegtsPlugin(): Plugin {
  return {
    name: 'douyu-flv-aac',
    enforce: 'pre',
    config: () => ({ optimizeDeps: { exclude: ['mpegts.js'] } }),
    resolveId: (id) => (id === 'mpegts.js' ? entry : null),
    load(id) {
      if (id !== entry) return null;
      const file = packageRequire.resolve('mpegts.js');
      this.addWatchFile(file);
      const code = readFileSync(file, 'utf8');
      if (code.split(aacSample).length !== 2)
        throw new Error('mpegts.js 的 AAC 解封装逻辑已变化，请检查斗鱼音频过滤器');
      const filter = `
        if (this._config.filterDouyuAac) {
          if ((${isDuplicateAacFill.toString()})(g.unit, g.dts, this.lastDouyuAacDts)) {
            this.douyuFillCount = (this.douyuFillCount || 0) + 1;
            if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope)
              self.postMessage({msg: 'douyu_aac_fill', data: this.douyuFillCount});
            return;
          }
          this.lastDouyuAacDts = g.dts;
        }`;
      const patched = code.replace(aacSample, () => aacSample + filter);
      return `const lib = { exports: {} };
        (function (module, exports) {
          ${patched}
        })(lib, lib.exports);
        export default lib.exports;`;
    },
  };
}
