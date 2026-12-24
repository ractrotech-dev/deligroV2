import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// What stands between this phone and a ring that actually wakes it.
class RingSetup {
  const RingSetup({
    required this.notifications,
    required this.fullScreen,
    required this.batteryUnrestricted,
    required this.manufacturer,
  });

  factory RingSetup.fromMap(Map<Object?, Object?> m) => RingSetup(
    notifications: m['notifications'] == true,
    fullScreen: m['fullScreen'] != false,
    batteryUnrestricted: m['batteryUnrestricted'] == true,
    manufacturer: '${m['manufacturer'] ?? ''}',
  );

  final bool notifications;
  final bool fullScreen;
  final bool batteryUnrestricted;
  final String manufacturer;

  /// Makers whose own "autostart" switch can stop a ring from waking the app.
  bool get hasAutostart => const {
    'xiaomi',
    'redmi',
    'poco',
    'vivo',
    'iqoo',
    'oppo',
    'realme',
    'oneplus',
  }.contains(manufacturer.toLowerCase());

  bool get ready => notifications && fullScreen && batteryUnrestricted;
}

/// The native ring (RingService.kt) through MainActivity's "deligro/ring"
/// channel. Every call is best-effort: a phone that can't ring still works.
class RingChannel {
  static const _ch = MethodChannel('deligro/ring');

  Future<bool> start(String ringId, {required String title, required String body, int timeoutSec = 300}) async {
    try {
      return await _ch.invokeMethod<bool>('start', {
            'ringId': ringId,
            'title': title,
            'body': body,
            'timeoutSec': timeoutSec,
          }) ??
          false;
    } catch (_) {
      return false;
    }
  }

  /// `*` stops every ring.
  Future<void> stop(String ringId) async {
    try {
      await _ch.invokeMethod<bool>('stop', {'ringId': ringId});
    } catch (_) {}
  }

  /// The ring whose notification was tapped, once; null when there was none.
  Future<String?> takeTapped() async {
    try {
      return await _ch.invokeMethod<String>('takeTappedRing');
    } catch (_) {
      return null;
    }
  }

  Future<RingSetup?> setup() async {
    try {
      final m = await _ch.invokeMethod<Map<Object?, Object?>>('setup');
      return m == null ? null : RingSetup.fromMap(m);
    } catch (_) {
      return null;
    }
  }

  /// [which]: `notifications`, `fullScreen`, `battery` or `autostart`.
  Future<void> openSettings(String which) async {
    try {
      await _ch.invokeMethod<bool>('openSettings', {'which': which});
    } catch (_) {}
  }
}

final ringChannelProvider = Provider((_) => RingChannel());

/// The Settings test ring (RingService.kt TEST_RING): it leaves no missed alert behind.
const testRingId = 'test:alert';

/// The screen a tapped ring opens. Ring ids come from the server
/// (src/lib/alerts/ring.ts): `ops:sos:<ticketId>`, `ops:order:<orderId>`
/// or `ops:<exceptionId>`.
String? ringPath(String? ringId) {
  if (ringId == null) return null;
  final m = RegExp(r'^ops:(sos:|order:)?([0-9a-fA-F-]{8,})$').firstMatch(ringId);
  if (m == null) return null;
  return switch (m.group(1)) {
    'sos:' => '/more/tickets/${m.group(2)}',
    'order:' => '/orders/${m.group(2)}',
    _ => '/live/exceptions?id=${m.group(2)}',
  };
}
