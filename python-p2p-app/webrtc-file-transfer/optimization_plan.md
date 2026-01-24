# Optimization Plan for WebRTC Speed Squeeze

To push transfer speeds closer to the theoretical max (often 100Mbps+ on local LAN), we will tweak the buffer and chunk parameters.

## Proposed Changes

1.  **Increase Chunk Size:**
    *   **Current:** 64KB
    *   **New:** 256KB (WebRTC implementations often handle up to 256KB chunks efficiently now, reducing function call overhead).

2.  **Aggressive Buffer Window:**
    *   **Current High Water Mark:** 1MB
    *   **New High Water Mark:** 8MB (Allows much more data to be "in flight").
    *   **Current Low Water Mark:** 256KB
    *   **New Low Water Mark:** 1MB (Ensures the pipe never runs dry).

3.  **Polling Interval:**
    *   **Current:** 10ms
    *   **New:** 1ms (Checks almost continuously to resume sending instantly).

## Risk Assessment
*   **High:** Larger chunks + larger buffer increases the risk of `RTCDataChannel.send` throwing an error if the browser decides it's "too full" abruptly.
*   **Mitigation:** We are keeping the backup (`script.js.bak`) to revert instantly if this causes crashes.
