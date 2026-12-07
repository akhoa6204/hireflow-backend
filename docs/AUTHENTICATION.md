# Authentication

```mermaid
sequenceDiagram
    participant U as User
    participant W as Workspace
    participant A as API
    U->>W: Sign in with HireFlow credentials
    W->>A: Submit login
    A-->>W: Access token and refresh cookie
    W->>A: Authorized requests
    W->>A: Refresh when session needs renewal
    A-->>W: Renewed session
```

Workspace sign-in is independent of connecting a Google account. Invitations activate an existing account. A temporary password requires the password change flow before normal workspace use. Access checks are enforced at the API. Google OAuth validates signed state and PKCE, and binds the verified identity to the workspace user. [Auth service](../src/service/auth.service.ts) · [Google service](../src/service/google.service.ts)
