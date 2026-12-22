/// What a permission reaches. `file` and `camera` open the phone's own picker or camera app,
/// which hands over only what is chosen, so neither has a prompt.
enum DeviceCapability { location, notifications, camera, file, ring }

/// One thing an app may ask for and everything it tells the person (permissions.ts).
class PrivacyPermission {
  const PrivacyPermission({
    required this.id,
    required this.capability,
    required this.feature,
    required this.isOptional,
    required this.isSensitive,
    required this.leavesDevice,
    required this.android,
    required this.version,
    required this.title,
    required this.summary,
    required this.why,
    required this.collected,
    required this.when,
    required this.sent,
    required this.recipients,
    required this.stored,
    required this.kept,
    required this.ifDenied,
    required this.alternative,
    required this.revoke,
  });

  final String id;
  final DeviceCapability capability;
  final String feature;
  final bool isOptional;
  final bool isSensitive;
  final bool leavesDevice;

  /// The manifest entries this explains.
  final List<String> android;

  /// Raised when the meaning changes: the explanation is then shown again.
  final int version;
  final String title;
  final String summary;
  final String why;
  final String collected;
  final String when;
  final String sent;
  final List<String> recipients;
  final String stored;
  final String kept;
  final String ifDenied;
  final String alternative;
  final String revoke;

  /// Whether the phone has a switch for it, as opposed to a picker.
  bool get asksThePhone => switch (capability) {
    DeviceCapability.location || DeviceCapability.notifications || DeviceCapability.ring => true,
    DeviceCapability.camera || DeviceCapability.file => false,
  };
}

class PrivacyConsent {
  const PrivacyConsent({
    required this.purpose,
    required this.inUse,
    required this.title,
    required this.summary,
    required this.detail,
    required this.whenOff,
    required this.version,
  });

  final String purpose;

  /// False: Deligro does not do this at all, so there is no switch.
  final bool inUse;
  final String title;
  final String summary;
  final String detail;
  final String whenOff;
  final int version;
}

class PrivacyRecipient {
  const PrivacyRecipient({required this.name, required this.does, required this.receives});

  final String name;
  final String does;
  final String receives;
}

class NeverRequested {
  const NeverRequested({required this.id, required this.label, required this.android, required this.why});

  final String id;
  final String label;
  final List<String> android;
  final String why;
}

/// Everything one app says about privacy.
class PrivacyRegistry {
  const PrivacyRegistry({
    required this.role,
    required this.permissions,
    required this.consents,
    required this.people,
    required this.companies,
  });

  final String role;
  final List<PrivacyPermission> permissions;
  final List<PrivacyConsent> consents;
  final List<PrivacyRecipient> people;
  final List<PrivacyRecipient> companies;

  PrivacyPermission permission(String id) => permissions.firstWhere(
    (p) => p.id == id,
    orElse: () => throw ArgumentError.value(id, 'id', 'not in the $role privacy registry'),
  );
}
