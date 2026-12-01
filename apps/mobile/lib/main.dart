import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'app.dart';

void main() {
  // ProviderScope holds every Riverpod provider (config, storage, API, auth state).
  runApp(const ProviderScope(child: SkillSphereApp()));
}
