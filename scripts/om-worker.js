// Wrangler aliases the library's WASM factory to this server-only entry.
// Workers supply a precompiled WebAssembly.Module, with no runtime code generation.
import factory from '../node_modules/@openmeteo/file-format-wasm/dist/om_file_format.web.js';
import module from '../node_modules/@openmeteo/file-format-wasm/dist/om_file_format.web.wasm';

export default function initialize(){
  return factory({instantiateWasm(imports,ready){
    const instance=new WebAssembly.Instance(module,imports);
    ready(instance,module);
    return instance.exports;
  }});
}
