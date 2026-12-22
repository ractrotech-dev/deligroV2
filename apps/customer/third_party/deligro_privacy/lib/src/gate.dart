import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import 'device.dart';
import 'permission_sheet.dart';
import 'permission_step.dart';
import 'types.dart';

enum PermissionOutcome {
  granted,

  /// A settings screen was opened and can't report back.
  asked,
  notNow,
  denied,

  /// Off in the phone's settings; the person was told how to turn it on.
  blocked,
  unsupported,
}

/// The one way a screen gets a permission:
///
///   registry → what the phone says now → Deligro's explanation → the phone's prompt → recorded answer
///
/// The phone is asked for its state every time and never remembered, so a permission taken back
/// in Settings counts from the next look.
class PermissionGate {
  PermissionGate({
    required this.registry,
    required this.device,
    required this.read,
    required this.write,
    required this.post,
  });

  final PrivacyRegistry registry;
  final PermissionDevice device;

  /// This phone's memory of answers (SharedPreferences in the apps).
  final String? Function(String key) read;
  final Future<void> Function(String key, String value) write;

  /// Sends one answer to `/api/privacy/permissions/events`. Best effort.
  final Future<void> Function(Map<String, Object?> event) post;

  final _running = <String, Future<PermissionOutcome>>{};

  /// Counts answers, so a card or the privacy screen looks again.
  final changes = ValueNotifier<int>(0);

  static String _key(String id) => 'deligro-permission:$id';

  AskMemory _memory(String id) {
    try {
      return AskMemory.fromJson(jsonDecode(read(_key(id)) ?? '{}') as Map<String, dynamic>);
    } catch (_) {
      return const AskMemory();
    }
  }

  void _remember(String id, AskMemory memory) {
    unawaited(write(_key(id), jsonEncode(memory.toJson())));
    changes.value++;
  }

  /// `event`: explained, not_now, granted, denied or blocked. Nothing else is ever sent.
  void record(String id, String event) {
    final body = {
      'permission': id,
      'event': event,
      'version': registry.permission(id).version,
      'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
    };
    unawaited(post(body).catchError((_) {}));
  }

  /// What the phone says now. A phone that can't answer has nothing to turn on.
  Future<DeviceState> state(String id) async {
    try {
      return await device.state(registry.permission(id).capability);
    } catch (e) {
      debugPrint('permission state: $e');
      return DeviceState.unsupported;
    }
  }

  /// The person tapped the feature. [explainedHere]: the button sits under the whole explanation
  /// already, so the sheet would only repeat it. [request] replaces the phone's prompt where a
  /// screen knows exactly which setting is missing.
  Future<PermissionOutcome> ask(
    BuildContext context,
    String id, {
    bool explainedHere = false,
    Future<void> Function()? request,
  }) => _once(context, id, tapped: true, explainedHere: explainedHere, request: request);

  /// A screen would like it. Explained once; after a no only a tap asks again.
  Future<PermissionOutcome> suggest(BuildContext context, String id) => _once(context, id, tapped: false);

  /// "Not now", from the sheet or from a screen that explains for itself.
  void decline(String id) {
    final m = _memory(id);
    _remember(id, AskMemory(accepted: m.accepted, declined: registry.permission(id).version, refused: m.refused));
    record(id, 'not_now');
  }

  /// Whether a screen may bring it up without being asked to.
  Future<bool> mayOffer(String id) async {
    final step = permissionStep(await state(id), _memory(id), registry.permission(id).version, tapped: false);
    return step == PermissionStep.explain || step == PermissionStep.system;
  }

  Future<PermissionOutcome> _once(
    BuildContext context,
    String id, {
    required bool tapped,
    bool explainedHere = false,
    Future<void> Function()? request,
  }) => _running[id] ??= _run(context, id, tapped, explainedHere, request).whenComplete(() {
    // A block: handing back what remove() returns would make this future wait for itself.
    _running.remove(id);
  });

  Future<PermissionOutcome> _run(
    BuildContext context,
    String id,
    bool tapped,
    bool explainedHere,
    Future<void> Function()? request,
  ) async {
    final item = registry.permission(id);
    final memory = _memory(id);
    // A setting the screen named itself is still explained, whatever the rest of the ring says.
    final now = request != null ? DeviceState.prompt : await state(id);
    switch (permissionStep(now, memory, item.version, tapped: tapped)) {
      case PermissionStep.ready:
        return PermissionOutcome.granted;
      case PermissionStep.unsupported:
        return PermissionOutcome.unsupported;
      case PermissionStep.leave:
        return PermissionOutcome.notNow;
      case PermissionStep.blocked:
        if (context.mounted) await _showBlocked(context, item);
        return PermissionOutcome.blocked;
      case PermissionStep.explain:
        record(id, 'explained');
        if (!explainedHere) {
          if (!context.mounted) return PermissionOutcome.notNow;
          if (!await showPermissionSheet(context, item)) {
            decline(id);
            return PermissionOutcome.notNow;
          }
        }
        _remember(id, AskMemory(accepted: item.version, refused: memory.refused));
      case PermissionStep.system:
        break;
    }

    final DeviceAnswer answer;
    try {
      if (request != null) {
        await request();
        answer = DeviceAnswer.opened;
      } else {
        answer = await device.request(item.capability);
      }
    } catch (e) {
      debugPrint('permission request: $e');
      return PermissionOutcome.denied;
    }
    switch (answer) {
      case DeviceAnswer.granted:
        _remember(id, AskMemory(accepted: item.version));
        record(id, 'granted');
        return PermissionOutcome.granted;
      case DeviceAnswer.opened:
        return PermissionOutcome.asked;
      case DeviceAnswer.denied || DeviceAnswer.blocked:
        _remember(id, AskMemory(accepted: item.version, refused: true));
        // After an earlier no the phone may show nothing at all, and a tap must not look dead.
        if (answer == DeviceAnswer.blocked || memory.refused) {
          if (context.mounted) await _showBlocked(context, item);
          return PermissionOutcome.blocked;
        }
        record(id, 'denied');
        return PermissionOutcome.denied;
    }
  }

  Future<void> _showBlocked(BuildContext context, PrivacyPermission item) async {
    record(item.id, 'blocked');
    if (await showPermissionBlockedSheet(context, item)) await device.openSettings();
  }
}
