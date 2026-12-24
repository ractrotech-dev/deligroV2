import 'dart:io';

import 'package:deligro_manager/core/ring.dart';
import 'package:flutter_test/flutter_test.dart';

/// The server rings managers with `ops:` ids (src/lib/alerts/ring.ts). These pin the
/// pieces that have to be in the app for a phone to make the sound.
void main() {
  const main = 'android/app/src/main';
  const kt = '$main/kotlin/com/ractrotech/deligro/manager';
  String read(String p) => File(p).readAsStringSync();
  const id = '9a1c6a52-7d7f-4f0e-9d8c-2a1f0b6c9e22';

  test('a tapped ring opens what is waiting', () {
    expect(ringPath('ops:$id'), '/live/exceptions?id=$id');
    expect(ringPath('ops:sos:$id'), '/more/tickets/$id');
    expect(ringPath('ops:order:$id'), '/orders/$id');
    for (final other in [null, '', testRingId, 'vendor:$id', 'ops:../../login', 'ops:sos:']) {
      expect(ringPath(other), isNull, reason: '$other');
    }
  });

  test('the sound is in the app and is a real recording', () {
    final f = File('$main/res/raw/deligro_ring.wav');
    expect(f.lengthSync(), greaterThan(10000));
    expect(String.fromCharCodes(f.readAsBytesSync().take(4)), 'RIFF');
  });

  test('the manifest declares the ring service, its permissions and the push extension', () {
    final m = read('$main/AndroidManifest.xml');
    for (final p in ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'USE_FULL_SCREEN_INTENT', 'WAKE_LOCK', 'VIBRATE']) {
      expect(m, contains('android.permission.$p"'));
    }
    expect(m, contains('android:name=".RingService"'));
    expect(m, contains('android:foregroundServiceType="mediaPlayback"'));
    expect(m, contains('com.ractrotech.deligro.manager.CardNotificationExtension'));
  });

  test('ops rings ring on the alarm stream and loop; a refused start still shows the notification', () {
    final ext = read('$kt/CardNotificationExtension.kt');
    expect(ext, contains('startsWith("ops:")'));
    expect(ext.indexOf('if (RingService.start('), lessThan(ext.lastIndexOf('event.preventDefault()')));
    final svc = read('$kt/RingService.kt');
    expect(svc, contains('USAGE_ALARM'));
    expect(svc, contains('isLooping = true'));
    // A locked phone launches the full-screen intent by itself: it must not count as a tap.
    expect(svc, contains('.setFullScreenIntent(openApp(null, auto = true), true)'));
    expect(svc, contains('.setContentIntent(openApp(ringId))'));
  });
}
