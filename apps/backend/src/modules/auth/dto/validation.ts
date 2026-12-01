import { Transform } from 'class-transformer';
import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import { passwordProblems } from '../password-policy.js';

/** Trims and lower-cases an email before validation ("  Ana@Uni.Example " -> "ana@uni.example"). */
export const NormalizeEmail = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );

/** Trims and collapses repeated spaces ("  Ana   Silva " -> "Ana Silva"). */
export const NormalizeSpaces = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : value,
  );

function emailFrom(
  args: ValidationArguments,
  field?: string,
): string | undefined {
  if (!field) return undefined;
  const value = (args.object as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Applies the SkillSphere password policy (see password-policy.ts).
 * `emailField` names the property holding the user's email, so the password
 * may not contain the email name. The message lists every problem but never
 * repeats the password itself.
 */
export function IsValidPassword(
  options: { emailField?: string } = {},
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isValidPassword',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          return (
            typeof value === 'string' &&
            passwordProblems(value, {
              email: emailFrom(args, options.emailField),
            }).length === 0
          );
        },
        defaultMessage(args: ValidationArguments) {
          if (typeof args.value !== 'string')
            return `${args.property} must be a string`;
          const problems = passwordProblems(args.value, {
            email: emailFrom(args, options.emailField),
          });
          return `${args.property} ${problems.join('; ')}`;
        },
      },
    });
  };
}

/** The value must equal another property, e.g. confirmPassword must match password. */
export function Match(
  otherProperty: string,
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'match',
      target: object.constructor,
      propertyName,
      constraints: [otherProperty],
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          return (
            value === (args.object as Record<string, unknown>)[otherProperty]
          );
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must match ${otherProperty}`;
        },
      },
    });
  };
}
