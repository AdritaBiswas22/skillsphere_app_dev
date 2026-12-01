import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The current time. Overridden in tests to check time-based rules
/// (e.g. "this session would start in the past").
final clockProvider = Provider<DateTime Function()>((ref) => DateTime.now);
