/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-5ccb27be'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "a8eddf3d19e4eedd337e2755c2fec168"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5e277c9dfe7c049e480bf1544ad266ea"
  }, {
    "url": "pwa-192x192.png",
    "revision": "1d111d001561444c12592849945af517"
  }, {
    "url": "index.html",
    "revision": "51273a96109c5230f349650758c51dcf"
  }, {
    "url": "icon.svg",
    "revision": "f40e589a65094a0444eae6705a34873a"
  }, {
    "url": "favicon.ico",
    "revision": "aec16cbd8600a1907065e0a836550e30"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "aa35bb1d5f6d2250a1406018d6bab754"
  }, {
    "url": "src/assets/images/persian_khatam_frame_clean.jpg",
    "revision": "0ec6231b3e497bbfabcd9497a1575665"
  }, {
    "url": "src/assets/images/nard_dice_logo_1797330546449.jpg",
    "revision": "71903f8fa28e3d82960a585d078a236d"
  }, {
    "url": "src/assets/images/khatam_wood_grain_1797319307046.jpg",
    "revision": "e78b1b606678e4d6bc70b92d258a13ee"
  }, {
    "url": "src/assets/images/khatam_walnut_backdrop_1797319305663.jpg",
    "revision": "d67277ccd7ceb3f4168e8468dab8aaa1"
  }, {
    "url": "src/assets/images/khatam_hero_board_1797319307489.jpg",
    "revision": "df5cdb20f525496ed9fcc46c90128db0"
  }, {
    "url": "src/assets/images/app_icon_khatam_1797322311496.jpg",
    "revision": "b9540f32ed5b52723ab355b4fac5783c"
  }, {
    "url": "assets/persian_khatam_frame_clean-IcDA059R.jpg",
    "revision": null
  }, {
    "url": "assets/index-z8GuPEQ1.css",
    "revision": null
  }, {
    "url": "assets/index-GzRDz-cK.js",
    "revision": null
  }, {
    "url": "pwa-192x192.png",
    "revision": "1d111d001561444c12592849945af517"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5e277c9dfe7c049e480bf1544ad266ea"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "a8eddf3d19e4eedd337e2755c2fec168"
  }, {
    "url": "manifest.webmanifest",
    "revision": "bba8e155f83e6e618cb4c0bb03a5bd7f"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("/index.html"), {
    denylist: [/^\/api\//, /^\/ws/, /^\/assets\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.StaleWhileRevalidate({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 15,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
