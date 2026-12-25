package libs.screenfacts;

import android.os.Build;
import android.os.StrictMode;
import android.os.strictmode.NonSdkApiUsedViolation;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Tells if a member that the read-by-name function looks up is part of the public SDK (docs/screen-facts.md).
 * Best effort: see the limits below.
 *
 * Android has no list of the public SDK at run time. What it has (API 28): StrictMode can tell a use of a
 * member that is not part of the SDK ("non-SDK interface"), at the moment of the reflective look-up. So the look-up
 * runs with that detection on, for this one call: the policy of the process before the call is put back after it.
 * A member that the system tells this way is refused, and nothing of the object is called. The system does not
 * give a member of its block list to a look-up at all (the app targets API 36): that one is "not a property".
 *
 * Only a report about THIS look-up counts: it must come on the thread of the look-up, and it must name a class of
 * the looked-up type (the class itself, a superclass or an interface) and one of the member names of the look-up.
 * A report about something else that another thread or library does in that moment is not taken.
 *
 * The answer for a class and name is kept: the policy changes once per class and name, not at each read.
 * The answer is also kept per member: the system tells the same member at most once in a second, so a member
 * that was told for one name (`type`) is not told again for another name of it (`getType`) a moment later.
 *
 * Limits: the system can stop to tell a member after a first permitted use of it in the process (by this app or
 * by a library, before this check ran): such a member is then read. Before API 28 the system cannot tell at all:
 * nothing is read there.
 */
final class ScreenFactsNonSdkCheck implements ScreenFactsReader.MemberCheck {
    private final Map<String, Boolean> answers = new HashMap<>();
    private final Set<String> markedMembers = new HashSet<>();

    @Override
    public boolean isSupported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
    }

    @Override
    public boolean isPublicMember(String member, boolean publicNow) {
        synchronized (answers) {
            if (!publicNow) {
                markedMembers.add(member);
            }
            return !markedMembers.contains(member);
        }
    }

    @Override
    public boolean isPublicApi(Class<?> type, String name, Runnable lookUp) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            return false;
        }
        String key = type.getName() + "#" + name;
        synchronized (answers) {
            Boolean known = answers.get(key);
            if (known != null) {
                if (known) {
                    lookUp.run();
                }
                return known;
            }
            final AtomicBoolean told = new AtomicBoolean(false);
            final Thread thread = Thread.currentThread();
            final Set<String> classes = classDescriptors(type);
            final Set<String> members = memberNames(name);
            StrictMode.VmPolicy before = StrictMode.getVmPolicy();
            try {
                StrictMode.setVmPolicy(new StrictMode.VmPolicy.Builder(before)
                        .detectNonSdkApiUsage()
                        // on the thread of the use, before it returns
                        .penaltyListener(Runnable::run, violation -> {
                            // a report without the known form counts (on this thread nothing else runs now)
                            if (violation instanceof NonSdkApiUsedViolation && Thread.currentThread() == thread
                                    && (!hasForm(violation.getMessage()) || isAbout(violation.getMessage(), classes, members))) {
                                told.set(true);
                            }
                        })
                        .build());
                lookUp.run();
            } finally {
                StrictMode.setVmPolicy(before);
            }
            boolean publicApi = !told.get();
            answers.put(key, publicApi);
            return publicApi;
        }
    }

    /** The descriptors ("Landroid/view/Display;") of a type, its superclasses and all their interfaces. */
    static Set<String> classDescriptors(Class<?> type) {
        Set<String> descriptors = new HashSet<>();
        collect(type, descriptors);
        return descriptors;
    }

    private static void collect(Class<?> type, Set<String> descriptors) {
        if (type == null || !descriptors.add("L" + type.getName().replace('.', '/') + ";")) {
            return;
        }
        collect(type.getSuperclass(), descriptors);
        for (Class<?> parent : type.getInterfaces()) {
            collect(parent, descriptors);
        }
    }

    /** The member names that a look-up of `name` tries: the name itself (a field or a getter), get<Name>, is<Name>. */
    static Set<String> memberNames(String name) {
        Set<String> names = new HashSet<>();
        if (name == null || name.isEmpty()) {
            return names;
        }
        String capital = Character.toUpperCase(name.charAt(0)) + name.substring(1);
        names.add(name);
        names.add("get" + capital);
        names.add("is" + capital);
        return names;
    }

    /** The class descriptor before the arrow of a report, or null when the text has another form. */
    private static String ownerOf(String message) {
        if (message == null) {
            return null;
        }
        int arrow = message.indexOf("->");
        for (int index = arrow - 1; index >= 0; index--) {
            if (message.charAt(index) == 'L' && (index == 0 || !isDescriptorChar(message.charAt(index - 1)))) {
                String owner = message.substring(index, arrow);
                return owner.endsWith(";") ? owner : null;
            }
        }
        return null;
    }

    /** True when the text of a report has the form "L<class>;-><member>...". */
    static boolean hasForm(String message) {
        return ownerOf(message) != null;
    }

    /**
     * True when the text of a report ("Landroid/view/Display;->getType()I", "Landroid/view/Display;->mType:I")
     * names one of the classes and one of the member names.
     */
    static boolean isAbout(String message, Set<String> classes, Set<String> members) {
        String owner = ownerOf(message);
        if (owner == null || !classes.contains(owner)) {
            return false;
        }
        int start = message.indexOf("->") + 2;
        int end = start;
        while (end < message.length() && Character.isJavaIdentifierPart(message.charAt(end))) {
            end++;
        }
        return members.contains(message.substring(start, end));
    }

    private static boolean isDescriptorChar(char c) {
        return Character.isJavaIdentifierPart(c) || c == '/' || c == '$';
    }
}
