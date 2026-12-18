// Jest setup provided by Grafana scaffolding
import './.config/jest-setup';

import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';

// jsdom has no MessageChannel; react-dom/server (React 19) needs it at import time.
// Unref port1 so the channel does not keep jest open. Same shim as Grafana core:
// https://github.com/facebook/react/issues/26608#issuecomment-1734172596
global.MessageChannel = class {
  constructor() {
    const channel = new NodeMessageChannel();
    this.port1 = new Proxy(channel.port1, {
      set(port1, prop, value) {
        const result = Reflect.set(port1, prop, value);
        if (prop === 'onmessage') {
          port1.unref();
        }
        return result;
      },
    });
    this.port2 = channel.port2;
  }
};

// jsdom 20 has no constructable stylesheets, so parse through a <style> element instead. Its CSS
// parser is not a browser's (it rejects CSS escapes outright), so CSS escaping behavior is covered
// by the Playwright tests rather than unit tests. Installed for every test file: the prototype is
// shared across files in a worker, so a shim kept from an earlier file would use that file's document.
CSSStyleSheet.prototype.replaceSync = function (text) {
  const style = document.createElement('style');
  style.textContent = text;
  document.head.appendChild(style);
  const rules = style.sheet ? Array.from(style.sheet.cssRules) : [];
  style.remove();
  Object.defineProperty(this, 'cssRules', { value: rules, configurable: true });
};
