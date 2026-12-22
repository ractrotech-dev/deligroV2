/// What the phone says about a permission right now.
enum DeviceState {
  granted,

  /// The phone can still show its own prompt.
  prompt,

  /// Refused in the phone: only its settings can change that.
  denied,
  unsupported,
}

/// What this phone remembers about one explanation. The numbers are the wording's version.
class AskMemory {
  const AskMemory({this.accepted, this.declined, this.refused = false});

  factory AskMemory.fromJson(Map<String, dynamic> j) => AskMemory(
    accepted: j['accepted'] is int ? j['accepted'] as int : null,
    declined: j['declined'] is int ? j['declined'] as int : null,
    refused: j['refused'] == true,
  );

  /// The wording the person last said "Enable" to.
  final int? accepted;

  /// The wording they last said "Not now" to.
  final int? declined;

  /// They said no in the phone's own prompt. Android still answers "can ask" after a first no.
  final bool refused;

  Map<String, Object?> toJson() => {'accepted': accepted, 'declined': declined, 'refused': refused};
}

enum PermissionStep {
  /// Already allowed.
  ready,

  /// Show Deligro's explanation, then the phone's prompt.
  explain,

  /// This wording was agreed to before: only the phone's prompt.
  system,

  /// Off in the phone: say how to turn it on.
  blocked,
  unsupported,

  /// Nobody tapped, and they said no before: stay quiet.
  leave,
}

/// The same rules as the website's permission-step.ts.
PermissionStep permissionStep(DeviceState state, AskMemory memory, int version, {required bool tapped}) {
  if (state == DeviceState.unsupported) return PermissionStep.unsupported;
  if (state == DeviceState.granted) return PermissionStep.ready;
  final saidNo = memory.declined == version || memory.refused || state == DeviceState.denied;
  if (!tapped && saidNo) return PermissionStep.leave;
  if (state == DeviceState.denied) return PermissionStep.blocked;
  return memory.accepted == version ? PermissionStep.system : PermissionStep.explain;
}
