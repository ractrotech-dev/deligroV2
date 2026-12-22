import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:onesignal_flutter/onesignal_flutter.dart';

import 'permission_step.dart';
import 'types.dart';

/// The phone's answer to its own prompt.
enum DeviceAnswer {
  granted,
  denied,

  /// The phone showed nothing, because it was refused for good earlier.
  blocked,

  /// A settings screen was opened; what was chosen is read when the app is back in front.
  opened,
}

/// The phone, as the gate sees it. Tests stand in for it.
abstract class PermissionDevice {
  Future<DeviceState> state(DeviceCapability capability);
  Future<DeviceAnswer> request(DeviceCapability capability);

  /// This app's page in the phone's settings.
  Future<void> openSettings();
}

/// The ringing service's needs (full screen, battery), where an app has one.
class RingAccess {
  const RingAccess({required this.ready, required this.open});

  /// Null when the phone can't say.
  final Future<bool?> Function() ready;

  /// Opens the phone's screen for whatever is still missing.
  final Future<void> Function() open;
}

final _pushReady = Completer<void>();

/// Starts the notification service. It asks nothing and is never given a location; the
/// permission is asked for by the gate, when a screen has a reason.
Future<void> startPush(String appId) async {
  await OneSignal.initialize(appId);
  await OneSignal.Location.setShared(false);
  if (!_pushReady.isCompleted) _pushReady.complete();
}

/// Whether this phone may show notifications. Until it may, nothing about it is linked to the
/// signed-in account.
bool get pushAllowed => OneSignal.Notifications.permission;

/// The only place in the four apps that asks a phone for a permission. Screens go through
/// `PermissionGate`, which explains first.
class PhoneDevice implements PermissionDevice {
  const PhoneDevice({required this.pushConfigured, this.ring});

  /// False in a build with no notification service: there is nothing to ask for.
  final bool pushConfigured;
  final RingAccess? ring;

  @override
  Future<DeviceState> state(DeviceCapability capability) async {
    switch (capability) {
      case DeviceCapability.location:
        return switch (await Geolocator.checkPermission()) {
          LocationPermission.always || LocationPermission.whileInUse => DeviceState.granted,
          LocationPermission.deniedForever => DeviceState.denied,
          LocationPermission.denied || LocationPermission.unableToDetermine => DeviceState.prompt,
        };
      case DeviceCapability.notifications:
        if (!pushConfigured) return DeviceState.unsupported;
        // Before the service has started it answers "off" for everyone.
        await _pushReady.future.timeout(const Duration(seconds: 8));
        if (OneSignal.Notifications.permission) return DeviceState.granted;
        return await OneSignal.Notifications.canRequest() ? DeviceState.prompt : DeviceState.denied;
      case DeviceCapability.ring:
        return switch (await ring?.ready()) {
          true => DeviceState.granted,
          false => DeviceState.prompt,
          null => DeviceState.unsupported,
        };
      case DeviceCapability.camera:
      case DeviceCapability.file:
        return DeviceState.unsupported;
    }
  }

  @override
  Future<DeviceAnswer> request(DeviceCapability capability) async {
    switch (capability) {
      case DeviceCapability.location:
        return answerOf(await requestLocation());
      case DeviceCapability.notifications:
        // false: OneSignal's own "open settings" box stays away; the gate says how instead.
        return await OneSignal.Notifications.requestPermission(false) ? DeviceAnswer.granted : DeviceAnswer.denied;
      case DeviceCapability.ring:
        await ring?.open();
        return DeviceAnswer.opened;
      case DeviceCapability.camera:
      case DeviceCapability.file:
        throw UnsupportedError('a picker needs no permission');
    }
  }

  @override
  Future<void> openSettings() async {
    await Geolocator.openAppSettings();
  }

  /// The phone's location prompt. [on] is the rider app's own geolocator seam.
  static Future<LocationPermission> requestLocation({GeolocatorPlatform? on}) =>
      (on ?? GeolocatorPlatform.instance).requestPermission();

  static DeviceAnswer answerOf(LocationPermission p) => switch (p) {
    LocationPermission.always || LocationPermission.whileInUse => DeviceAnswer.granted,
    // An iPhone says "for good" after the first no, which the person has just given.
    LocationPermission.deniedForever =>
      defaultTargetPlatform == TargetPlatform.iOS ? DeviceAnswer.denied : DeviceAnswer.blocked,
    LocationPermission.denied || LocationPermission.unableToDetermine => DeviceAnswer.denied,
  };
}
