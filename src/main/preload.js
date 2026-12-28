const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (fn) => ipcRenderer.on(channel, (_, ...args) => fn(...args));

contextBridge.exposeInMainWorld('zap', {
  mac: process.platform === 'darwin',
  templates: call('templates'),
  list: call('projects:list'), create: call('projects:create'), open: call('projects:open'),
  save: call('projects:save'), rename: call('projects:rename'), duplicate: call('projects:duplicate'),
  saveSnapshot: call('projects:snapshot'), projectMenu: call('projects:menu'), trash: call('projects:trash'),
  capture: call('preview:capture'), kill: call('preview:kill'),
  modules: {
    catalog: call('modules:catalog'), list: call('modules:list'), search: call('modules:search'), install: call('modules:install'),
    remove: call('modules:remove'), types: call('modules:types'), ensure: call('modules:ensure'), onProgress: on('module-progress'),
  },
  copy: call('clipboard:write'),
  prefs: call('prefs:get'), setPrefs: call('prefs:set'), fullscreen: call('window:fullscreen'),
  onCommand: on('command'), onFullscreen: on('fullscreen'), onFlush: on('flush'),
  flushed: () => ipcRenderer.send('flushed'),
});
