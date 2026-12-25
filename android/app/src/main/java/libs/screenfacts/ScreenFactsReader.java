package libs.screenfacts;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Reads one public property of an object by its name and gives the value in a form that JS can take
 * (docs/screen-facts.md). Plain Java: no Android class is named here, so the JVM tests cover all of it.
 *
 * A property is a public field, or a public getter without arguments (getX, isX, hasX, ...). The type is
 * checked on the declaration, before anything is called: a number, a boolean, a string, or one of the
 * small value classes of Android (Rect, Point, Insets, Size). Anything else is refused. Never throws.
 *
 * The member is looked up on the public class that the caller names (android.view.Window, not the class of the
 * object, which can be one of the system that is not public). A member that is not part of the public SDK is
 * refused: the look-up runs inside a MemberCheck, which tells if the system marked it (ScreenFactsNonSdkCheck).
 */
public final class ScreenFactsReader {
    public static final String REASON_UNKNOWN_ROOT = "unknownRoot";
    public static final String REASON_INVALID_NAME = "invalidName";
    public static final String REASON_PRIVATE_NAME = "privateName";
    public static final String REASON_NO_OBJECT = "noObject";
    public static final String REASON_NOT_A_PROPERTY = "notAProperty";
    public static final String REASON_HAS_ARGUMENTS = "hasArguments";
    public static final String REASON_UNSUPPORTED_TYPE = "unsupportedType";
    public static final String REASON_EXCEPTION = "exception";
    /** The member is not part of the public SDK. */
    public static final String REASON_NOT_PUBLIC_API = "notPublicApi";
    /** This version of the OS cannot tell if a member is part of the public SDK: nothing is read. */
    public static final String REASON_UNSUPPORTED_OS = "unsupportedOs";

    /** The name is on the list of names that are not given (see isDenied). */
    public static final String REASON_NOT_ALLOWED = "notAllowed";

    /**
     * Public members of a root that are no facts of the screen or the window, and that the module does not give:
     * the SIM country and network codes of the configuration.
     */
    private static final Map<String, Set<String>> DENIED = new HashMap<>();

    static {
        DENIED.put("configuration", new HashSet<>(Arrays.asList("mcc", "mnc")));
    }

    /**
     * True when `name` of `root` is on the list, under its plain name or a getter name (`mcc`, `getMcc`,
     * `isMcc`), in any case of the letters.
     */
    public static boolean isDenied(Object root, Object name) {
        if (!(root instanceof String) || !(name instanceof String)) {
            return false;
        }
        Set<String> names = DENIED.get(root);
        if (names == null) {
            return false;
        }
        String plain = ((String) name).toLowerCase(java.util.Locale.ROOT);
        for (String prefix : new String[]{"", "get", "is", "has"}) {
            if (plain.startsWith(prefix) && names.contains(plain.substring(prefix.length()))) {
                return true;
            }
        }
        return false;
    }

    /** Runs a look-up of a member and tells if that member is one of the public SDK. */
    public interface MemberCheck {
        /** False when this OS cannot tell: the reader then reads nothing. */
        boolean isSupported();

        /**
         * Runs `lookUp` for the member `name` of `type`. True when the look-up touched nothing outside the
         * public SDK.
         */
        boolean isPublicApi(Class<?> type, String name, Runnable lookUp);

        /**
         * The answer for the member that a look-up found (`member`: its full signature). `publicNow` is what
         * `isPublicApi` said for that look-up. A member that was marked once stays marked, also when a later
         * look-up reaches it by another name (`type` and `getType`) and the system does not tell it again.
         */
        boolean isPublicMember(String member, boolean publicNow);
    }

    /** A check that takes every member: for the JVM tests, where every class is one of the test. */
    static final MemberCheck NO_CHECK = new MemberCheck() {
        @Override
        public boolean isSupported() {
            return true;
        }

        @Override
        public boolean isPublicApi(Class<?> type, String name, Runnable lookUp) {
            lookUp.run();
            return true;
        }

        @Override
        public boolean isPublicMember(String member, boolean publicNow) {
            return publicNow;
        }
    };

    private static final int NAME_MAX = 64;

    /** A getter starts with one of these: a method with another name (an action) is never called. */
    private static final String[] GETTER_PREFIXES = {"get", "is", "has", "can", "should", "supports"};

    /** The value classes of Android that are given as an object of their numbers. */
    private static final Set<String> VALUE_CLASSES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "android.graphics.Rect", "android.graphics.RectF", "android.graphics.Point",
            "android.graphics.PointF", "android.graphics.Insets", "android.util.Size", "android.util.SizeF")));

    /** Value classes with the sides of a rectangle: given as x, y, width, height (the form of the snapshot). */
    private static final Set<String> RECT_CLASSES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "android.graphics.Rect", "android.graphics.RectF")));

    private final Set<String> valueClasses;
    private final Set<String> rectClasses;
    private final MemberCheck memberCheck;

    /** The reader of the app, with the check of the system. */
    public static ScreenFactsReader withCheck(MemberCheck memberCheck) {
        return new ScreenFactsReader(VALUE_CLASSES, RECT_CLASSES, memberCheck);
    }

    /** For tests: a reader that takes other classes as value classes. */
    ScreenFactsReader(Set<String> valueClasses, Set<String> rectClasses, MemberCheck memberCheck) {
        this.valueClasses = valueClasses;
        this.rectClasses = rectClasses;
        this.memberCheck = memberCheck;
    }

    private static Map<String, Object> refused(String reason, String type) {
        Map<String, Object> result = new HashMap<>();
        result.put("available", false);
        result.put("reason", reason);
        if (type != null) {
            result.put("type", type);
        }
        return result;
    }

    private static Map<String, Object> available(Object value, String type) {
        Map<String, Object> result = new HashMap<>();
        result.put("available", true);
        result.put("value", value);
        result.put("type", type);
        return result;
    }

    /** A number for JS: null when the value is not finite (JSON has no NaN and no infinity). */
    public static Object number(double value) {
        return Double.isNaN(value) || Double.isInfinite(value) ? null : (Object) value;
    }

    /** True for a plain property name: a letter, then letters and digits, at most 64 characters. */
    public static boolean isValidName(Object name) {
        if (!(name instanceof String)) {
            return false;
        }
        String text = (String) name;
        if (text.isEmpty() || text.length() > NAME_MAX) {
            return false;
        }
        for (int index = 0; index < text.length(); index++) {
            char c = text.charAt(index);
            boolean letter = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
            boolean digit = c >= '0' && c <= '9';
            if (!(letter || (digit && index > 0))) {
                return false;
            }
        }
        return true;
    }

    private static boolean isNumberOrBoolean(Class<?> type) {
        return (type.isPrimitive() && type != void.class)
                || type == Boolean.class || type == Byte.class || type == Short.class
                || type == Integer.class || type == Long.class || type == Float.class
                || type == Double.class || type == Character.class;
    }

    /** True when a value of this declared type can be given to JS. */
    boolean isValueType(Class<?> type) {
        return type != null && (isNumberOrBoolean(type) || type == String.class || type == CharSequence.class
                || valueClasses.contains(type.getName()));
    }

    private static boolean hasGetterPrefix(String name) {
        for (String prefix : GETTER_PREFIXES) {
            if (name.length() > prefix.length() && name.startsWith(prefix)
                    && Character.isUpperCase(name.charAt(prefix.length()))) {
                return true;
            }
        }
        return false;
    }

    /** A number, a boolean or a string as a value for JS. */
    private static Object plain(Object value) {
        if (value == null || value instanceof Boolean || value instanceof String) {
            return value;
        }
        if (value instanceof Character || value instanceof CharSequence) {
            return value.toString();
        }
        if (value instanceof Float || value instanceof Double) {
            return number(((Number) value).doubleValue());
        }
        if (value instanceof Number) {
            // JS numbers are doubles
            return ((Number) value).doubleValue();
        }
        return null;
    }

    /**
     * A value for JS. Numbers, booleans and strings as they are; a value class as a map of its public
     * number fields (Insets: left, top, right, bottom; Point: x, y) or, when it has none, of its public number
     * getters (Size: width, height). A rectangle (Rect, RectF) as x, y, width, height, the form of the snapshot.
     * Null for null. Throws IllegalArgumentException for any other object.
     */
    public Object convert(Object value) {
        if (value == null) {
            return null;
        }
        Class<?> type = value.getClass();
        if (isNumberOrBoolean(type) || value instanceof CharSequence) {
            return plain(value);
        }
        if (!valueClasses.contains(type.getName())) {
            throw new IllegalArgumentException(type.getName());
        }
        Map<String, Object> result = new HashMap<>();
        try {
            for (Field field : type.getFields()) {
                if (!Modifier.isStatic(field.getModifiers()) && isNumberOrBoolean(field.getType())) {
                    result.put(field.getName(), plain(field.get(value)));
                }
            }
            if (result.isEmpty()) {
                for (Method method : type.getMethods()) {
                    String name = method.getName();
                    if (method.getDeclaringClass() == type && !Modifier.isStatic(method.getModifiers())
                            && method.getParameterTypes().length == 0 && name.startsWith("get") && name.length() > 3
                            && isNumberOrBoolean(method.getReturnType())) {
                        String key = Character.toLowerCase(name.charAt(3)) + name.substring(4);
                        result.put(key, plain(method.invoke(value)));
                    }
                }
            }
        } catch (Throwable error) {
            throw new IllegalArgumentException(type.getName());
        }
        if (rectClasses.contains(type.getName())) {
            Object left = result.get("left");
            Object top = result.get("top");
            Object right = result.get("right");
            Object bottom = result.get("bottom");
            if (!(left instanceof Number && top instanceof Number && right instanceof Number && bottom instanceof Number)) {
                throw new IllegalArgumentException(type.getName());
            }
            Map<String, Object> rect = new HashMap<>();
            rect.put("x", left);
            rect.put("y", top);
            rect.put("width", number(((Number) right).doubleValue() - ((Number) left).doubleValue()));
            rect.put("height", number(((Number) bottom).doubleValue() - ((Number) top).doubleValue()));
            return rect;
        }
        return result;
    }

    /** True when the class has a public method with this name that takes arguments. */
    private static boolean hasMethodWithArguments(Class<?> type, String name) {
        try {
            for (Method method : type.getMethods()) {
                if (method.getName().equals(name) && method.getParameterTypes().length > 0) {
                    return true;
                }
            }
        } catch (Throwable ignored) {
            // no answer
        }
        return false;
    }

    /** What a look-up found. */
    private static final class Found {
        Field field;
        Method method;
    }

    /**
     * Reads the property `name` of `target`: a public instance field, or a public getter without arguments,
     * looked up on `publicClass` (a public class of the SDK that `target` is an instance of).
     * Result: {available: true, value, type} or {available: false, reason, type?}.
     */
    public Map<String, Object> read(Object target, Class<?> publicClass, Object name) {
        if (name instanceof String && ((String) name).startsWith("_")) {
            return refused(REASON_PRIVATE_NAME, null);
        }
        if (!isValidName(name)) {
            return refused(REASON_INVALID_NAME, null);
        }
        if (target == null || publicClass == null) {
            return refused(REASON_NO_OBJECT, null);
        }
        if (!memberCheck.isSupported()) {
            return refused(REASON_UNSUPPORTED_OS, null);
        }
        if (!Modifier.isPublic(publicClass.getModifiers()) || !publicClass.isInstance(target)) {
            return refused(REASON_NOT_A_PROPERTY, null);
        }
        final String property = (String) name;
        try {
            // a public getter without arguments: the name itself, or get<Name> / is<Name>
            String capital = Character.toUpperCase(property.charAt(0)) + property.substring(1);
            final String[] candidates = hasGetterPrefix(property)
                    ? new String[]{property, "get" + capital, "is" + capital}
                    : new String[]{"get" + capital, "is" + capital};
            final Found found = new Found();
            boolean publicApi = memberCheck.isPublicApi(publicClass, property, () -> {
                try {
                    Field field = publicClass.getField(property);
                    if (!Modifier.isStatic(field.getModifiers()) && Modifier.isPublic(field.getDeclaringClass().getModifiers())) {
                        found.field = field;
                        return;
                    }
                } catch (NoSuchFieldException | SecurityException ignored) {
                    // no field with this name
                }
                for (String candidate : candidates) {
                    try {
                        Method method = publicClass.getMethod(candidate);
                        if (!Modifier.isStatic(method.getModifiers())
                                && Modifier.isPublic(method.getDeclaringClass().getModifiers())) {
                            found.method = method;
                            return;
                        }
                    } catch (NoSuchMethodException | SecurityException ignored) {
                        // look further
                    }
                }
            });
            if (found.field != null) {
                publicApi = memberCheck.isPublicMember(found.field.toGenericString(), publicApi);
            } else if (found.method != null) {
                publicApi = memberCheck.isPublicMember(found.method.toGenericString(), publicApi);
            }
            if (!publicApi) {
                // nothing of the object was called
                return refused(REASON_NOT_PUBLIC_API, null);
            }
            if (found.field != null) {
                String typeName = found.field.getType().getName();
                if (!isValueType(found.field.getType())) {
                    return refused(REASON_UNSUPPORTED_TYPE, typeName);
                }
                return available(convert(found.field.get(target)), typeName);
            }
            if (found.method != null) {
                String typeName = found.method.getReturnType().getName();
                if (!isValueType(found.method.getReturnType())) {
                    return refused(REASON_UNSUPPORTED_TYPE, typeName);
                }
                return available(convert(found.method.invoke(target)), typeName);
            }
            boolean withArguments = false;
            for (String candidate : candidates) {
                withArguments = withArguments || hasMethodWithArguments(publicClass, candidate);
            }
            return refused(withArguments ? REASON_HAS_ARGUMENTS : REASON_NOT_A_PROPERTY, null);
        } catch (Throwable error) {
            return refused(REASON_EXCEPTION, null);
        }
    }

    /** The same, with the class of the object as the public class (an object of a public class). */
    public Map<String, Object> read(Object target, Object name) {
        return read(target, target == null ? null : target.getClass(), name);
    }

    /** The value of `read`, or null when it is not available. */
    public Object valueOf(Object target, String name) {
        Map<String, Object> result = read(target, name);
        return Boolean.TRUE.equals(result.get("available")) ? result.get("value") : null;
    }
}
