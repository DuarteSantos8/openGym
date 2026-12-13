package ch.duartesantos.opengym;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Publishes a new snapshot only after the staged write is installed. */
final class ClientCertificateAliases {
    enum Result { SAVED, CANCELLED, FAILED }

    @FunctionalInterface
    interface Store {
        boolean save(Map<String, String> snapshot, BooleanSupplier beginPublication);
    }

    static final class Publication {
        private enum State { OPEN, CANCELLED, COMMITTING }
        private final AtomicReference<State> state = new AtomicReference<>(State.OPEN);

        void cancel() {
            state.compareAndSet(State.OPEN, State.CANCELLED);
        }

        boolean cancelled() {
            return state.get() == State.CANCELLED;
        }

        // The worker claims publication after staging. UI cancellation never waits for disk.
        boolean begin() {
            return state.compareAndSet(State.OPEN, State.COMMITTING);
        }
    }

    private final Store store;
    private volatile Map<String, String> saved;
    private Publication maintenance;
    private boolean optional;

    ClientCertificateAliases(Map<String, ?> existing, Store store) {
        Map<String, String> initial = new HashMap<>();
        existing.forEach((key, value) -> {
            if (value instanceof String text) initial.put(key, text);
        });
        saved = Collections.unmodifiableMap(initial);
        this.store = store;
    }

    Map<String, String> snapshot() {
        return saved;
    }

    synchronized Publication replaceMaintenance(boolean forget, boolean prune) {
        if (maintenance != null) maintenance.cancel();
        optional = !forget && prune;
        maintenance = forget || optional ? new Publication() : null;
        return maintenance;
    }

    synchronized void cancelPrune() {
        if (optional) maintenance.cancel();
    }

    boolean update(Consumer<Map<String, String>> edit) {
        return update(edit, new Publication()) == Result.SAVED;
    }

    // Called by the single writer for all Activities. Only confirmed aliases can leave it.
    Result update(Consumer<Map<String, String>> edit, Publication publication) {
        if (publication.cancelled()) return Result.CANCELLED;
        Map<String, String> next = new HashMap<>(saved);
        edit.accept(next);
        if (next.equals(saved)) return publication.begin() ? Result.SAVED : Result.CANCELLED;
        try {
            if (!store.save(next, publication::begin)) return publication.cancelled() ? Result.CANCELLED : Result.FAILED;
        } catch (RuntimeException unavailable) {
            return publication.cancelled() ? Result.CANCELLED : Result.FAILED;
        }
        saved = Collections.unmodifiableMap(next);
        return Result.SAVED;
    }
}
