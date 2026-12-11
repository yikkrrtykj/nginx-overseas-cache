### Five-minute browser comparison

Same Windows Chromium installation and Go fixture, one 300-second sample per product after sign-in and reload. The baseline uses the rc.4 product tree `05eee4ca6f1b0ab54f405ce82a868136fb069039`. The updated console uses `569ab716d724c079daa6bad745f03c07db04d335`. The Linux CI comparison is a separate 65-second measurement in the browser artifact.

| Metric | rc.4 | Updated |
| --- | ---: | ---: |
| API requests, including configuration read | 304 | 304 |
| Decoded API bodies | 271,865 B | 273,581 B |
| JS and CSS bytes | 49,707 B | 73,549 B |
| Gzip JS and CSS | 15,331 B | 23,802 B |
| First contentful paint | 64 ms | 60 ms |
| DOMContentLoaded | 86.5 ms | 113.1 ms |
| Renderer task time | 8,436 ms | 3,671 ms |
| Peak sampled JS heap | 2.77 MiB | 4.29 MiB |

This is one fixture run per product. The updated console adds static assets and uses more sampled heap, with the same request count. Timing and heap results describe this run.

<details>
<summary>Raw Chromium and HTTP measurements</summary>

```json
[
  {
    "label": "rc4",
    "seconds": 300,
    "loadMs": 1160.3190000000031,
    "domContentLoadedMs": 86.5,
    "firstContentfulPaintMs": 64,
    "rendererTaskMs": 8436.423999999999,
    "usedJavaScriptHeapBytes": [
      2037720,
      2675196,
      2772080,
      2837824,
      2907560,
      2252928,
      2329864,
      2385932,
      2452304,
      2536604,
      2591632,
      2303228,
      2374624,
      2428208,
      2494264,
      2561652,
      2610888,
      2315332,
      2386736,
      2435588,
      2501640,
      2569040,
      2618124,
      2328460,
      2403700,
      2452552,
      2518608,
      2586012,
      2635084,
      2344308,
      2416408,
      2465260,
      2531316,
      2598720,
      2648628,
      2353340,
      2428688,
      2478180,
      2544808,
      2612208,
      2661144,
      2369204,
      2440212,
      2500140,
      2559096,
      2625136,
      2692544,
      2276664,
      2350544,
      2419672,
      2469892,
      2535936,
      2608624,
      2228668,
      2304048,
      2372092,
      2422028,
      2490060,
      2558348,
      2607196
    ],
    "requestsAndAssets": {
      "/app.css": {
        "requests": 1,
        "responseBytes": 11497,
        "gzipBytes": 3029
      },
      "/assets/console.js": {
        "requests": 1,
        "responseBytes": 27128,
        "gzipBytes": 8409
      },
      "/assets/api.js": {
        "requests": 1,
        "responseBytes": 1072,
        "gzipBytes": 558
      },
      "/assets/configuration.js": {
        "requests": 1,
        "responseBytes": 8015,
        "gzipBytes": 2424
      },
      "/assets/components.js": {
        "requests": 1,
        "responseBytes": 1995,
        "gzipBytes": 911
      },
      "/api/v2/config": {
        "requests": 1,
        "responseBytes": 214
      },
      "/api/v2/diagnostics": {
        "requests": 101,
        "responseBytes": 78961
      },
      "/api/v2/status": {
        "requests": 101,
        "responseBytes": 114928
      },
      "/api/v2/traffic": {
        "requests": 101,
        "responseBytes": 77762
      }
    }
  },
  {
    "label": "r3",
    "seconds": 300,
    "loadMs": 1228.4988000000012,
    "domContentLoadedMs": 113.10000000149012,
    "firstContentfulPaintMs": 60,
    "rendererTaskMs": 3671.449,
    "usedJavaScriptHeapBytes": [
      3692920,
      4383132,
      4493196,
      3933724,
      4031064,
      2480092,
      2571544,
      2641532,
      2723636,
      2823320,
      2882352,
      2964280,
      3047484,
      3106112,
      3189504,
      3272860,
      3331696,
      2681248,
      2764528,
      2823176,
      2905032,
      2988240,
      3046888,
      3130112,
      3213332,
      3271980,
      3353856,
      2802228,
      2860876,
      2567444,
      2660752,
      2723284,
      2805160,
      2888380,
      2947592,
      3029464,
      3112960,
      3171608,
      3254048,
      3337268,
      3395916,
      2755600,
      2840324,
      2910496,
      2996356,
      3078212,
      3148164,
      3223180,
      3305056,
      3388276,
      3449820,
      2908272,
      2646300,
      2709400,
      2808356,
      2892276,
      2950892,
      3033924,
      3117048,
      3175648
    ],
    "requestsAndAssets": {
      "/app.css": {
        "requests": 1,
        "responseBytes": 13653,
        "gzipBytes": 3683
      },
      "/assets/console.js": {
        "requests": 1,
        "responseBytes": 3675,
        "gzipBytes": 1195
      },
      "/assets/api.js": {
        "requests": 1,
        "responseBytes": 1065,
        "gzipBytes": 554
      },
      "/assets/components.js": {
        "requests": 1,
        "responseBytes": 2074,
        "gzipBytes": 927
      },
      "/assets/format.js": {
        "requests": 1,
        "responseBytes": 920,
        "gzipBytes": 420
      },
      "/assets/connections.js": {
        "requests": 1,
        "responseBytes": 7448,
        "gzipBytes": 2529
      },
      "/assets/navigation.js": {
        "requests": 1,
        "responseBytes": 2358,
        "gzipBytes": 884
      },
      "/assets/theme.js": {
        "requests": 1,
        "responseBytes": 1120,
        "gzipBytes": 505
      },
      "/assets/diagnostics.js": {
        "requests": 1,
        "responseBytes": 22426,
        "gzipBytes": 6995
      },
      "/assets/configuration.js": {
        "requests": 1,
        "responseBytes": 13040,
        "gzipBytes": 3736
      },
      "/assets/traffic.js": {
        "requests": 1,
        "responseBytes": 5770,
        "gzipBytes": 2374
      },
      "/api/v2/config": {
        "requests": 1,
        "responseBytes": 214
      },
      "/api/v2/diagnostics": {
        "requests": 101,
        "responseBytes": 80685
      },
      "/api/v2/traffic": {
        "requests": 101,
        "responseBytes": 77759
      },
      "/api/v2/status": {
        "requests": 101,
        "responseBytes": 114923
      }
    }
  }
]
```

</details>
