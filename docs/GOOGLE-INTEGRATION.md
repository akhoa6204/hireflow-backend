# Google integration

| Integration | Flow |
| --- | --- |
| Gmail | Poll authorized mailbox queries, review eligible attachments and replies, send recruiting messages through the connected account. |
| Forms | Connect an edit URL, map question IDs and job options, then poll configured responses. |
| Drive intake | Fetch metadata and bytes of the file referenced by the form upload response. |
| Drive backup | Team lead grants access with Picker. Worker stores CV copies in the configured writable folder and records results. |
| Calendar and Meet | Create and update interview events on the organizer's owned calendar. Online events request a Meet conference via Calendar. |

Use the same Google Cloud project for the OAuth and Picker configuration and register the appropriate origin and callback. See [SystemConfig](../SYSTEM-CONFIGURATION.md) and the [OAuth scope and verification inventory](../GOOGLE-OAUTH-VERIFICATION.md).
