# SOZO CallOps mobile integration

## Backend configuration

Set the values below in backend/.env and restart the backend.

| Setting | Value |
| --- | --- |
| FIREBASE_SERVICE_ACCOUNT_JSON | Complete Firebase Admin service account JSON as a private backend environment variable. Use this when the host does not accept file uploads. |
| GOOGLE_APPLICATION_CREDENTIALS | Alternative absolute path to a backend-only Firebase Admin key file. |
| FIREBASE_PROJECT_ID | Firebase project used by the Android app. |
| MOBILE_API_PUBLIC_URL | Public HTTPS base ending in /api, for example https://moonlike-unpicked-evict.ngrok-free.dev/api if it routes to this CallOps backend. Required to return playable recording and attachment links. |
| MOBILE_SIGNING_SECRET | Random secret of at least 32 characters. Required for password reset codes and expiring media links. |
| SMTP_* | Existing SMTP settings used for password reset OTPs. |

Set EXPO_PUBLIC_API_BASE_URL in the Expo app to the public CallOps API base. Point the tunnel or reverse proxy to CallOps on port 3000 and preserve the Authorization header and original API path. Use the public HTTPS URL on physical phones.

The API allows browser requests from any origin without credentialed cookies. Native Android/iOS apps are not subject to browser CORS restrictions; browser clients should use bearer-token authentication rather than cross-origin cookies.

## Expo Android push registration

Configure the Expo Android build with google-services.json from the same Firebase project using android.googleServicesFile. Use a native development or production build on a physical device. The backend expects a native Android FCM token from getDevicePushTokenAsync().

Add this to the mobile app as services/pushService.ts.

```ts
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { apiRequest } from './api';

export async function registerCallOpsNotifications() {
  if (Platform.OS !== 'android') return () => {};

  await Notifications.setNotificationChannelAsync('callops', {
    name: 'CallOps updates',
    importance: Notifications.AndroidImportance.HIGH,
  });

  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return () => {};

  const register = (token: string) => apiRequest('/devices/push-token', {
    method: 'POST',
    body: { token },
    authenticated: true,
  });
  const token = await Notifications.getDevicePushTokenAsync();
  await register(token.data);

  const subscription = Notifications.addPushTokenListener((next) => {
    void register(next.data).catch(() => console.warn('CallOps push token refresh failed.'));
  });
  return () => subscription.remove();
}
```

Call this after authentication succeeds and when restoring a signed-in app session. Dispose the listener on sign-out or unmount. The server removes the registration on logout. Use one root notification handler if you want banners while the app is open, and use notification data.type and optional data.leadId for navigation after a tap.

## Compatibility

- Login returns data.user, data.accessToken, and data.refreshToken. The server supports rotating credentials at POST /auth/refresh. The current app client must call that endpoint if it wants automatic renewal.
- Telecaller lead and student routes are restricted to assigned records. Student conversion marks an assigned lead as converted and returns its student view. A separate student login is outside this API.
- Follow-ups use the current callback per lead. Scheduling another one replaces the prior callback. Schedule reminders run on the backend; completing or rescheduling a callback suppresses the previous reminder.
- Note attachments and recordings use multipart uploads up to 10 MB per file and 30-minute signed links. Recording upload requires consent on the lead. Refresh the item list for new links.
- One mobile session per telecaller is supported. The owner and existing telecaller web sessions use their existing cookie auth.

## Android channel error on Profile

The profile permission refresh only needs to read notification permissions. Apply
EXPO_ANDROID_CHANNEL.patch from the Expo project root to remove channel creation
from that refresh, use the FCM channel ID callops, and create the channel with only
its name and importance when enabling or testing notifications.

If channel creation still fails, verify native package compatibility with
npx expo install --check, then test with a fresh native Android development build.
The permission-status patch is independent of Firebase credentials. Real push
delivery still needs google-services.json, backend Firebase credentials, and a
registered native FCM token.
