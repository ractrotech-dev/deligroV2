import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/env.dart';
import '../core/api.dart';
import '../core/ring.dart';
import 'prefs.dart';
import 'providers.dart';

/// Every permission this app asks for goes through here: Deligro's explanation first, then the
/// phone's prompt, then the answer on record.
final permissionGateProvider = Provider<PermissionGate>((ref) {
  final prefs = ref.watch(prefsProvider);
  return PermissionGate(
    registry: managerPrivacy,
    device: ref.watch(permissionDeviceProvider),
    read: prefs.getString,
    write: (key, value) async => prefs.setString(key, value),
    // Nobody signed in, nothing to record it under.
    post: (event) async {
      if (ref.read(supabaseProvider).auth.currentUser != null) await ref.read(apiProvider).post('/api/privacy/permissions/events', event);
    },
  );
});

/// The phone. Tests put their own here.
final permissionDeviceProvider = Provider<PermissionDevice>(
  (ref) => PhoneDevice(
    pushConfigured: Env.oneSignalAppId.isNotEmpty,
    ring: RingAccess(
      ready: () async {
        final setup = await ref.read(ringChannelProvider).setup();
        return setup == null ? null : setup.fullScreen && setup.batteryUnrestricted;
      },
      open: () async {
        final ring = ref.read(ringChannelProvider);
        final setup = await ring.setup();
        await ring.openSettings(setup?.fullScreen == false ? 'fullScreen' : 'battery');
      },
    ),
  ),
);

final privacyApiProvider = Provider<PrivacyApi>((ref) {
  final api = ref.watch(apiProvider);
  Future<Map<String, dynamic>> call(Future<Map<String, dynamic>> Function() send) async {
    try {
      return await send();
    } on ApiException catch (e) {
      throw PrivacyApiException(e.status, e.code);
    }
  }

  return PrivacyApi(
    get: (path) => call(() => api.get(path)),
    post: (path, body) => call(() => api.post(path, body)),
    delete: (path) => call(() => api.delete(path)),
  );
});
