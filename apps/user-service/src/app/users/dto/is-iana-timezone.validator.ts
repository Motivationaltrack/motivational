import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

/**
 * True only for zone names the runtime's ICU database actually knows.
 *
 * A regex can confirm `Foo/Bar` *looks* like a zone, but the scheduler derives
 * every habit deadline, streak boundary and call window from this value — an
 * unknown zone would throw at deadline-evaluation time, far from the request
 * that introduced it. Ask ICU instead of guessing.
 */
export function isIanaTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function IsIanaTimezone(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isIanaTimezone',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown) => isIanaTimezone(value),
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} must be a valid IANA timezone name (e.g. Asia/Kolkata)`,
      },
    });
  };
}
