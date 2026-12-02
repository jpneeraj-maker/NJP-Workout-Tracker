import { supabase } from "./supabaseClient";
import { useEffect, useState, useRef } from "react";
import {
  DndContext,
  closestCenter,
} from "@dnd-kit/core";

import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";

import { CSS } from "@dnd-kit/utilities";

import LandingPage from "./pages/LandingPage";
import WorkoutPreviewPage from "./pages/WorkoutPreviewPage";
import WorkoutPage from "./pages/WorkoutPage";
import SettingsPage from "./pages/SettingsPage";
import HistoryPage from "./pages/HistoryPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import ExerciseRepoPage from "./pages/ExerciseRepoPage";
import { workoutData } from "./workoutData.js";
import { buildBestAvailableProgram } from "./programRecovery.js";
import { attachLatestStorageImages } from "./storageImageRecovery.js";
import {
  countProgramExercises,
  ensureCloudWriteFrozenByDefault,
  isCloudWriteFrozen,
  mergeWorkoutHistories,
  rememberGoodCloudMeta,
  saveLocalRollingBackup,
} from "./cloudSafety.js";
import {
  createStretchEntry,
  formatDurationSeconds,
  formatHistorySessionTitle,
  getAmrapDurationMinutes,
  getDayFinisher,
  getEmomDurationMinutes,
  getLocalSaveKey,
  getTimedCircuitDurationMinutes,
  isAmrapDay,
  isEmomDay,
  isTimedCircuitDay,
  loadStretchRoutineNames,
  rememberStretchRoutineName,
  upsertDayStretch,
} from "./schema.js";

import appBackground from "./app-background.png";
import {
  playFootballWhistle,
  playStretchCue,
  playTimerAlert,
  unlockWorkoutAudio,
} from "./sounds";

function SortableExerciseCard({ id, children }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      className="mb-4"
    >
      {children(listeners)}
    </div>
  );
}
function App() {

const defaultProgram = {
  routines: {
    0: {
      days: [
        { name: "Push A", exercises: [] },
        { name: "Pull A", exercises: [] },
        { name: "Legs", exercises: [] },
        { name: "Push B", exercises: [] },
        { name: "Pull B", exercises: [] }
      ]
    }
  }
};

function normalizeToRoutinesProgram(program) {
  if (!program || typeof program !== "object") return null;
  if (program.routines) return program;
  if (program.weeks) {
    const routines = {};
    Object.keys(program.weeks)
      .sort((a, b) => Number(a) - Number(b))
      .forEach((key, index) => {
        routines[String(index)] = program.weeks[key];
      });
    return { ...program, routines };
  }
  return null;
}

function pickRichestProgram(...candidates) {
  let best = null;
  let bestCount = -1;
  for (const candidate of candidates) {
    const normalized = normalizeToRoutinesProgram(candidate);
    if (!normalized?.routines) continue;
    const count = countProgramExercises(normalized);
    if (count > bestCount) {
      best = normalized;
      bestCount = count;
    }
  }
  return best || defaultProgram;
}

function isSeedLikeProgram(program) {
  const routines = Object.values(
    normalizeToRoutinesProgram(program)?.routines || {}
  );
  if (!routines.length) return true;
  if (countProgramExercises(program) === 0) return true;
  return routines.every((routine) =>
    /^week\s*\d+$/i.test(String(routine?.name || "").trim())
  );
}

function isRecoveredFragmentProgram(program) {
  const names = Object.values(program?.routines || {}).map((routine) =>
    String(routine?.name || "").trim().toLowerCase()
  );
  if (!names.length) return true;
  // Earlier auto-recovery left many partial/historical leftovers.
  if (names.some((name) => name === "routine 6" || name === "football" || name === "hiit")) {
    return true;
  }
  if (names.length !== new Set(names).size) return true;
  return false;
}

function countRoutines(program) {
  const routines = normalizeToRoutinesProgram(program)?.routines || {};
  return Array.isArray(routines)
    ? routines.length
    : Object.keys(routines).length;
}

function chooseProgramToLoad({ cloud, local, seed, history }) {
  const cloudProgram = normalizeToRoutinesProgram(cloud);
  const localProgram = normalizeToRoutinesProgram(local);
  const seedProgram = normalizeToRoutinesProgram(seed);
  const bestAvailable = buildBestAvailableProgram(history);

  const cloudCount = countProgramExercises(cloudProgram);
  const localCount = countProgramExercises(localProgram);
  const bestCount = countProgramExercises(bestAvailable);

  const localOk = localCount > 0 && !isSeedLikeProgram(localProgram);
  const cloudOk =
    cloudCount > 0 &&
    !isSeedLikeProgram(cloudProgram) &&
    !isRecoveredFragmentProgram(cloudProgram);

  // Local curated edits (new routines, rebuilds) must win over a history
  // reconstruction — history rebuilds cannot include never-logged routines.
  if (localOk && cloudOk) {
    if (
      localCount > cloudCount ||
      (localCount === cloudCount &&
        countRoutines(localProgram) >= countRoutines(cloudProgram))
    ) {
      return localProgram;
    }
    return cloudProgram;
  }
  if (localOk) return localProgram;
  if (cloudOk) return cloudProgram;

  // Recovery only when neither local nor cloud has a real program.
  if (bestCount > 0) return bestAvailable;

  return pickRichestProgram(
    cloudProgram,
    localProgram,
    seedProgram,
    defaultProgram
  );
}

const [data, setData] = useState(defaultProgram);
const [isDataLoaded, setIsDataLoaded] = useState(false);
const [hasLoadedCloudData, setHasLoadedCloudData] = useState(false);

const [selectedRoutine, setSelectedRoutine] = useState(() => {
  const saved = localStorage.getItem("selected-routine");
  return saved ? saved : "0";
});
  const [selectedDay, setSelectedDay] = useState(() => {
  const saved = localStorage.getItem("selected-day");
  return saved ? Number(saved) : 0;
});
const savedWorkoutState = JSON.parse(
  localStorage.getItem("active-workout-state") || "{}"
);
const [workoutMode, setWorkoutMode] = useState(
  savedWorkoutState.workoutMode ?? false
);

const [isPausedWorkout, setIsPausedWorkout] = useState(
  savedWorkoutState.isPaused === true
);

const [settingsSource, setSettingsSource] = useState(null);
const settingsUnsavedRef = useRef(false);

const handleSettingsUnsavedChange = (dirty) => {
  settingsUnsavedRef.current = Boolean(dirty);
};

const [transitionDirection, setTransitionDirection] = useState("forward");
const [isTransitioning, setIsTransitioning] = useState(false);
function navigateWithTransition(callback, direction = "forward") {
  setTransitionDirection(direction);
  setIsTransitioning(true);

  setTimeout(() => {
    callback();
    setIsTransitioning(false);
  }, 250);
}

const [activeWorkoutScreen, setActiveWorkoutScreen] = useState(
  savedWorkoutState.activeWorkoutScreen ?? null
);

// possible values: "active", "rest-set", "rest-exercise", "summary"

const [activeExerciseIndex, setActiveExerciseIndex] = useState(
  savedWorkoutState.activeExerciseIndex ?? 0
);

const [activeSetIndex, setActiveSetIndex] = useState(
  savedWorkoutState.activeSetIndex ?? 0
);

const [workoutStartTime, setWorkoutStartTime] = useState(
  savedWorkoutState.workoutStartTime ?? null
);
const [workoutSeconds, setWorkoutSeconds] = useState(
  savedWorkoutState.workoutSeconds ?? 0
);

const [finalWorkoutSeconds, setFinalWorkoutSeconds] = useState(
  savedWorkoutState.finalWorkoutSeconds ?? 0
);

const [restSeconds, setRestSeconds] = useState(
  savedWorkoutState.restSeconds ?? 60
);

const [restPaused, setRestPaused] = useState(
  savedWorkoutState.restPaused ?? false
);

const [skippedSets, setSkippedSets] = useState(
  savedWorkoutState.skippedSets ?? 0
);

const [showEndWorkoutConfirm, setShowEndWorkoutConfirm] = useState(false);
const [endWorkoutBusy, setEndWorkoutBusy] = useState(false);

const [workoutHistory, setWorkoutHistory] = useState(() => {
  const saved = localStorage.getItem("workout-history");
  return saved ? JSON.parse(saved) : [];
});

const [expandedHistoryIndex, setExpandedHistoryIndex] = useState(null);

const [activeScreen, setActiveScreen] = useState(
  savedWorkoutState.activeScreen ?? "landing"
);

const [activeTab, setActiveTab] = useState(
  savedWorkoutState.activeTab ?? "workout"
);

const [expandedExerciseIndex, setExpandedExerciseIndex] = useState(null);

const [showLastWorkout, setShowLastWorkout] = useState(false);
const [completedWorkoutName, setCompletedWorkoutName] = useState("");
const [completedWorkout, setCompletedWorkout] = useState(null);
const [completedStretch, setCompletedStretch] = useState(null);
const [stretchSeconds, setStretchSeconds] = useState(0);
const [stretchStartTime, setStretchStartTime] = useState(null);
const [stretchRoutineName, setStretchRoutineName] = useState("");
const [stretchOnlyMode, setStretchOnlyMode] = useState(false);
const [stretchRoutineNames, setStretchRoutineNames] = useState(() =>
  loadStretchRoutineNames()
);

const [amrapCircuitsCompleted, setAmrapCircuitsCompleted] = useState(
  savedWorkoutState.amrapCircuitsCompleted ?? 0
);
const [amrapSecondsRemaining, setAmrapSecondsRemaining] = useState(
  savedWorkoutState.amrapSecondsRemaining ?? 0
);
const [amrapPartialEntries, setAmrapPartialEntries] = useState(
  savedWorkoutState.amrapPartialEntries ?? []
);

const restEndsAtRef = useRef(
  Number.isFinite(Number(savedWorkoutState.restEndsAt))
    ? Number(savedWorkoutState.restEndsAt)
    : null
);
const amrapEndsAtRef = useRef(
  Number.isFinite(Number(savedWorkoutState.amrapEndsAt))
    ? Number(savedWorkoutState.amrapEndsAt)
    : null
);

function beginRestCountdown(seconds = 60) {
  const secs = Math.max(0, Number(seconds) || 0);
  setRestSeconds(secs);
  setRestPaused(false);
  restEndsAtRef.current = Date.now() + secs * 1000;
}

function clearRestDeadline() {
  restEndsAtRef.current = null;
}

/** Adjust live rest countdown and keep the wall-clock deadline in sync. */
function adjustRestCountdown(deltaSeconds) {
  const delta = Number(deltaSeconds) || 0;
  setRestSeconds((prev) => {
    const fromDeadline = restEndsAtRef.current
      ? secondsUntil(restEndsAtRef.current)
      : null;
    const current =
      fromDeadline === null || fromDeadline === undefined
        ? Math.max(0, Number(prev) || 0)
        : fromDeadline;
    const next = Math.max(0, current + delta);
    if (!restPaused) {
      restEndsAtRef.current = Date.now() + next * 1000;
    } else {
      restEndsAtRef.current = null;
    }
    return next;
  });
}

function beginAmrapCountdown(seconds) {
  const secs = Math.max(0, Number(seconds) || 0);
  setAmrapSecondsRemaining(secs);
  amrapEndsAtRef.current = Date.now() + secs * 1000;
}

function secondsUntil(deadline) {
  if (!Number.isFinite(Number(deadline))) return null;
  return Math.max(0, Math.ceil((Number(deadline) - Date.now()) / 1000));
}

function buildActiveWorkoutSnapshot(overrides = {}) {
  return {
    workoutMode,
    activeWorkoutScreen,
    activeExerciseIndex,
    activeSetIndex,
    workoutStartTime,
    workoutSeconds,
    restSeconds,
    restPaused,
    restEndsAt: restEndsAtRef.current,
    skippedSets,
    activeScreen,
    activeTab,
    finalWorkoutSeconds,
    isPaused: isPausedWorkout,
    selectedRoutine,
    selectedDay,
    pausedAt: isPausedWorkout ? Date.now() : null,
    amrapCircuitsCompleted,
    amrapSecondsRemaining,
    amrapEndsAt: amrapEndsAtRef.current,
    amrapPartialEntries,
    stretchStartTime,
    stretchSeconds,
    ...overrides,
  };
}

function writeActiveWorkoutSnapshot(snapshot) {
  try {
    localStorage.setItem("active-workout-state", JSON.stringify(snapshot));
  } catch (err) {
    console.warn("Failed to persist active workout state", err);
  }
}

const sessionRef = useRef({});
sessionRef.current = {
  workoutMode,
  activeWorkoutScreen,
  activeExerciseIndex,
  activeSetIndex,
  workoutStartTime,
  workoutSeconds,
  restSeconds,
  restPaused,
  skippedSets,
  activeScreen,
  activeTab,
  finalWorkoutSeconds,
  isPausedWorkout,
  selectedRoutine,
  selectedDay,
  amrapCircuitsCompleted,
  amrapSecondsRemaining,
  amrapPartialEntries,
  stretchStartTime,
  stretchSeconds,
};

const syncTimersRef = useRef(() => {});

useEffect(() => {
  writeActiveWorkoutSnapshot(buildActiveWorkoutSnapshot());
}, [
  workoutMode,
  activeWorkoutScreen,
  activeExerciseIndex,
  activeSetIndex,
  workoutStartTime,
  workoutSeconds,
  restSeconds,
  restPaused,
  skippedSets,
  activeScreen,
  activeTab,
  finalWorkoutSeconds,
  isPausedWorkout,
  selectedRoutine,
  selectedDay,
  amrapCircuitsCompleted,
  amrapSecondsRemaining,
  amrapPartialEntries,
  stretchStartTime,
  stretchSeconds,
]);

// Persist while backgrounded; only mark paused on full pagehide (PWA close).
// Switching apps must NOT freeze the live workout/rest UI.
useEffect(() => {
  const persistLiveSession = () => {
    const s = sessionRef.current;
    if (!s.workoutMode && !s.isPausedWorkout) return;

    let workoutSecs = s.workoutSeconds;
    if (s.workoutMode && s.workoutStartTime && !s.isPausedWorkout) {
      workoutSecs = Math.max(
        0,
        Math.floor((Date.now() - s.workoutStartTime) / 1000)
      );
    }

    let restSecs = s.restSeconds;
    if (restEndsAtRef.current && !s.restPaused) {
      restSecs = secondsUntil(restEndsAtRef.current) ?? restSecs;
    }

    let amrapSecs = s.amrapSecondsRemaining;
    if (
      amrapEndsAtRef.current &&
      (s.activeWorkoutScreen === "amrap-active" ||
        s.activeWorkoutScreen === "emom-active" ||
        s.activeWorkoutScreen === "finisher-amrap" ||
        s.activeWorkoutScreen === "finisher-emom")
    ) {
      amrapSecs = secondsUntil(amrapEndsAtRef.current) ?? amrapSecs;
    }

    let stretchSecs = s.stretchSeconds;
    if (s.activeWorkoutScreen === "stretch" && s.stretchStartTime) {
      stretchSecs = Math.max(
        0,
        Math.floor((Date.now() - s.stretchStartTime) / 1000)
      );
    }

    writeActiveWorkoutSnapshot({
      ...s,
      workoutSeconds: workoutSecs,
      restSeconds: restSecs,
      amrapSecondsRemaining: amrapSecs,
      stretchSeconds: stretchSecs,
      restEndsAt: restEndsAtRef.current,
      amrapEndsAt: amrapEndsAtRef.current,
    });
  };

  const flushPausedForColdStart = () => {
    const s = sessionRef.current;
    if (!s.workoutMode) return;

    persistLiveSession();

    writeActiveWorkoutSnapshot({
      ...s,
      workoutMode: false,
      isPaused: true,
      activeScreen: "app",
      activeTab: "workout",
      pausedAt: Date.now(),
      restEndsAt: restEndsAtRef.current,
      amrapEndsAt: amrapEndsAtRef.current,
    });

    setIsPausedWorkout(true);
    setWorkoutMode(false);
    setActiveScreen("app");
    setActiveTab("workout");
  };

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      persistLiveSession();
      return;
    }
    syncTimersRef.current?.();
  };

  window.addEventListener("pagehide", flushPausedForColdStart);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.removeEventListener("pagehide", flushPausedForColdStart);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}, []);

  useEffect(() => {
    // Never persist the empty bootstrapping default before load finishes.
    if (!isDataLoaded) return;
    localStorage.setItem("workout-app-data", JSON.stringify(data));
  }, [data, isDataLoaded]);

  // Throttled local rolling backups while rebuilding (works even if cloud frozen).
  useEffect(() => {
    if (!isDataLoaded) return;
    if (countProgramExercises(data) <= 0) return;
    if (!Array.isArray(workoutHistory)) return;

    const timeout = setTimeout(() => {
      saveLocalRollingBackup(
        {
          workoutPlans: data,
          workoutHistory,
          selectedRoutine,
          selectedDay,
          exportDate: new Date().toISOString(),
          version: 1,
        },
        "local-edit"
      );
    }, 8000);

    return () => clearTimeout(timeout);
  }, [data, isDataLoaded, workoutHistory, selectedRoutine, selectedDay]);

  useEffect(() => {
  console.log("DATA CHANGED", data);
}, [data]);

  useEffect(() => {
async function loadData() {
  try {
    console.log("LOAD STARTED");
    ensureCloudWriteFrozenByDefault();

    const { data: row, error } = await supabase
      .from("workout_data")
      .select("data")
      .eq("user_id", "default-user")
      .maybeSingle();

    if (error) throw error;
console.log("SUPABASE DATA:", row?.data);

const stored = localStorage.getItem("workout-app-data");
const localData = stored ? JSON.parse(stored) : null;

console.log("LOCAL DATA:", localData);

const supabaseData = row?.data;
const cloudWorkoutPlans = supabaseData?.workoutPlans;
const cloudWorkoutHistory = supabaseData?.workoutHistory;
const cloudSelectedRoutine = supabaseData?.selectedRoutine;
const cloudSelectedDay = supabaseData?.selectedDay;
const cloudWorkoutState = supabaseData?.activeWorkoutState;

const localHistory = (() => {
  try {
    const raw = localStorage.getItem("workout-history");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
})();
const historyForRecovery = mergeWorkoutHistories(
  cloudWorkoutHistory,
  localHistory
);

let chosenProgram = chooseProgramToLoad({
  cloud: cloudWorkoutPlans,
  local: localData,
  seed: workoutData,
  history: historyForRecovery,
});

// Never replace a richer local rebuild with a thinner chosen program.
const localExerciseCount = countProgramExercises(localData);
const chosenExerciseCount = countProgramExercises(chosenProgram);
if (
  localExerciseCount > 0 &&
  (chosenExerciseCount < localExerciseCount ||
    (chosenExerciseCount === localExerciseCount &&
      countRoutines(localData) > countRoutines(chosenProgram)))
) {
  console.warn(
    "Keeping richer local program instead of thinner load candidate",
    {
      localExerciseCount,
      chosenExerciseCount,
      localRoutines: countRoutines(localData),
      chosenRoutines: countRoutines(chosenProgram),
    }
  );
  chosenProgram = normalizeToRoutinesProgram(localData) || chosenProgram;
}

// Re-attach yesterday's uploaded Storage images (files survived the wipe).
try {
  chosenProgram = await attachLatestStorageImages(chosenProgram);
} catch (err) {
  console.warn("Image reattach failed", err);
}

console.log(
  "SETTING DATA FROM RECOVERY/LOAD",
  countProgramExercises(chosenProgram),
  "exercises",
  Object.values(chosenProgram?.routines || {}).map((r) => r?.name)
);

setData(chosenProgram);

// Never drop phone or cloud history sessions — merge both.
const resolvedHistory = mergeWorkoutHistories(
  cloudWorkoutHistory,
  localHistory
);

if (resolvedHistory.length > 0) {
  setWorkoutHistory(resolvedHistory);
}

// Ratchet last-known-good from whatever rich source we still have.
rememberGoodCloudMeta({
  exerciseCount: Math.max(
    countProgramExercises(cloudWorkoutPlans),
    countProgramExercises(localData),
    countProgramExercises(chosenProgram)
  ),
  historyLength: resolvedHistory.length,
});

// Prefer local in-progress session (PWA close) over cloud; fall back to cloud pause.
const localSession = (() => {
  try {
    return JSON.parse(localStorage.getItem("active-workout-state") || "{}");
  } catch {
    return {};
  }
})();

const sessionToRestore =
  localSession?.workoutMode === true || localSession?.isPaused === true
    ? localSession
    : cloudWorkoutState?.isPaused === true
      ? cloudWorkoutState
      : null;

if (sessionToRestore) {
  if (sessionToRestore.selectedRoutine !== undefined) {
    setSelectedRoutine(String(sessionToRestore.selectedRoutine));
  } else if (cloudSelectedRoutine !== undefined) {
    setSelectedRoutine(cloudSelectedRoutine);
  }
  if (sessionToRestore.selectedDay !== undefined) {
    setSelectedDay(Number(sessionToRestore.selectedDay));
  } else if (cloudSelectedDay !== undefined) {
    setSelectedDay(cloudSelectedDay);
  }
  if (sessionToRestore.activeExerciseIndex !== undefined) {
    setActiveExerciseIndex(sessionToRestore.activeExerciseIndex);
  }
  if (sessionToRestore.activeSetIndex !== undefined) {
    setActiveSetIndex(sessionToRestore.activeSetIndex);
  }
  if (sessionToRestore.workoutSeconds !== undefined) {
    setWorkoutSeconds(sessionToRestore.workoutSeconds);
  }
  if (sessionToRestore.restSeconds !== undefined) {
    setRestSeconds(sessionToRestore.restSeconds);
  }
  if (sessionToRestore.restPaused !== undefined) {
    setRestPaused(sessionToRestore.restPaused);
  }
  if (sessionToRestore.skippedSets !== undefined) {
    setSkippedSets(sessionToRestore.skippedSets);
  }
  if (sessionToRestore.workoutStartTime !== undefined) {
    setWorkoutStartTime(sessionToRestore.workoutStartTime);
  }
  if (sessionToRestore.finalWorkoutSeconds !== undefined) {
    setFinalWorkoutSeconds(sessionToRestore.finalWorkoutSeconds);
  }
  if (sessionToRestore.activeWorkoutScreen !== undefined) {
    setActiveWorkoutScreen(sessionToRestore.activeWorkoutScreen);
  }
  if (sessionToRestore.amrapCircuitsCompleted !== undefined) {
    setAmrapCircuitsCompleted(sessionToRestore.amrapCircuitsCompleted);
  }
  if (sessionToRestore.amrapSecondsRemaining !== undefined) {
    setAmrapSecondsRemaining(sessionToRestore.amrapSecondsRemaining);
  }
  if (sessionToRestore.amrapPartialEntries !== undefined) {
    setAmrapPartialEntries(sessionToRestore.amrapPartialEntries);
  }

  if (Number.isFinite(Number(sessionToRestore.restEndsAt))) {
    restEndsAtRef.current = Number(sessionToRestore.restEndsAt);
  }
  if (Number.isFinite(Number(sessionToRestore.amrapEndsAt))) {
    amrapEndsAtRef.current = Number(sessionToRestore.amrapEndsAt);
  }
  if (sessionToRestore.stretchStartTime !== undefined) {
    setStretchStartTime(sessionToRestore.stretchStartTime);
  }
  if (sessionToRestore.stretchSeconds !== undefined) {
    setStretchSeconds(sessionToRestore.stretchSeconds);
  }

  // Land on preview with Resume (paused), matching intentional pause UX.
  setIsPausedWorkout(true);
  setWorkoutMode(false);
  setActiveScreen("app");
  setActiveTab("workout");
  writeActiveWorkoutSnapshot({
    ...sessionToRestore,
    workoutMode: false,
    isPaused: true,
    activeScreen: "app",
    activeTab: "workout",
    pausedAt: Date.now(),
    restEndsAt: restEndsAtRef.current,
    amrapEndsAt: amrapEndsAtRef.current,
  });
} else {
  if (cloudSelectedRoutine !== undefined) {
    setSelectedRoutine(cloudSelectedRoutine);
  }
  if (cloudSelectedDay !== undefined) {
    setSelectedDay(cloudSelectedDay);
  }

  // No mid-workout: reopen Settings if an unsaved draft exists.
  try {
    const unsaved = localStorage.getItem("settings-unsaved-draft");
    if (unsaved) {
      setActiveScreen("app");
      setActiveTab("settings");
    }
  } catch {
    // ignore
  }
}

  } catch (err) {
    console.error("Supabase load failed", err);

    const stored = localStorage.getItem("workout-app-data");
    const localData = stored ? JSON.parse(stored) : null;
    let localHistory = [];
    try {
      const raw = localStorage.getItem("workout-history");
      localHistory = raw ? JSON.parse(raw) : [];
    } catch {
      localHistory = [];
    }
    setData(
      chooseProgramToLoad({
        cloud: null,
        local: localData,
        seed: workoutData,
        history: localHistory,
      })
    );

    // Still restore local mid-workout / Settings draft when offline.
    try {
      const localSession = JSON.parse(
        localStorage.getItem("active-workout-state") || "{}"
      );
      if (localSession?.workoutMode === true || localSession?.isPaused === true) {
        if (localSession.selectedRoutine !== undefined) {
          setSelectedRoutine(String(localSession.selectedRoutine));
        }
        if (localSession.selectedDay !== undefined) {
          setSelectedDay(Number(localSession.selectedDay));
        }
        if (localSession.activeExerciseIndex !== undefined) {
          setActiveExerciseIndex(localSession.activeExerciseIndex);
        }
        if (localSession.activeSetIndex !== undefined) {
          setActiveSetIndex(localSession.activeSetIndex);
        }
        if (localSession.workoutSeconds !== undefined) {
          setWorkoutSeconds(localSession.workoutSeconds);
        }
        if (localSession.restSeconds !== undefined) {
          setRestSeconds(localSession.restSeconds);
        }
        if (localSession.activeWorkoutScreen !== undefined) {
          setActiveWorkoutScreen(localSession.activeWorkoutScreen);
        }
        if (localSession.amrapCircuitsCompleted !== undefined) {
          setAmrapCircuitsCompleted(localSession.amrapCircuitsCompleted);
        }
        if (localSession.amrapSecondsRemaining !== undefined) {
          setAmrapSecondsRemaining(localSession.amrapSecondsRemaining);
        }
        if (localSession.amrapPartialEntries !== undefined) {
          setAmrapPartialEntries(localSession.amrapPartialEntries);
        }
        setIsPausedWorkout(true);
        setWorkoutMode(false);
        setActiveScreen("app");
        setActiveTab("workout");
      } else if (localStorage.getItem("settings-unsaved-draft")) {
        setActiveScreen("app");
        setActiveTab("settings");
      }
    } catch {
      // ignore
    }
  } finally {
    // ✅ ALWAYS runs
    console.log("LOAD COMPLETE");
    setIsDataLoaded(true);
    setHasLoadedCloudData(true);
  }
}

  loadData();
}, []);

// Cloud writes are manual only (Settings → Cloud Upload). No autosave.

useEffect(() => {
  localStorage.setItem("selected-routine", selectedRoutine);
}, [selectedRoutine]);
useEffect(() => {
  localStorage.setItem("selected-day", selectedDay);
}, [selectedDay]);
useEffect(() => {
  localStorage.setItem(
    "workout-history",
    JSON.stringify(workoutHistory)
  );
}, [workoutHistory]);
useEffect(() => {
  const handlePopState = () => {
    if (activeScreen !== "app") return;

    // Swipe/browser back leaving Settings with unsaved edits.
    if (activeTab === "settings" && settingsUnsavedRef.current) {
      const leave = window.confirm(
        "You have unsaved changes in Settings.\n\nLeave without saving?"
      );
      if (!leave) {
        window.history.pushState({ screen: "app" }, "");
        return;
      }
      settingsUnsavedRef.current = false;
      try {
        localStorage.removeItem("settings-unsaved-draft");
      } catch {
        // ignore
      }
    }

    setWorkoutMode(false);
    setExpandedExerciseIndex(null);
    setActiveScreen("landing");
  };

  window.addEventListener("popstate", handlePopState);

  return () => {
    window.removeEventListener("popstate", handlePopState);
  };
}, [activeScreen, activeTab]);

useEffect(() => {
  if (
    !workoutMode ||
    activeWorkoutScreen === "summary" ||
    activeWorkoutScreen === "stretch"
  ) {
    return;
  }

  // Only pause workout clock if the user paused during a rest screen.
  const resting =
    activeWorkoutScreen === "rest-set" ||
    activeWorkoutScreen === "rest-exercise";
  if (resting && restPaused) {
    return;
  }

  if (activeWorkoutScreen === "amrap-partial") {
    return;
  }

  const interval = setInterval(() => {
    if (!workoutStartTime) return;
    setWorkoutSeconds(
      Math.max(0, Math.floor((Date.now() - workoutStartTime) / 1000))
    );
  }, 1000);

  return () => clearInterval(interval);
}, [workoutMode, restPaused, activeWorkoutScreen, workoutStartTime]);

const lastStretchBeepBucketRef = useRef(-1);

useEffect(() => {
  if (!workoutMode || activeWorkoutScreen !== "stretch") {
    lastStretchBeepBucketRef.current = -1;
    return;
  }

  // Unlock audio on stretch entry (needs a prior user gesture on mobile).
  unlockWorkoutAudio();

  const interval = setInterval(() => {
    if (!stretchStartTime) return;
    const secs = Math.max(
      0,
      Math.floor((Date.now() - stretchStartTime) / 1000)
    );
    setStretchSeconds(secs);
    // Cue every 30s so stretch holds stay even (skip t=0).
    const bucket = Math.floor(secs / 30);
    if (bucket > 0 && bucket !== lastStretchBeepBucketRef.current) {
      lastStretchBeepBucketRef.current = bucket;
      playStretchCue();
    }
  }, 1000);

  return () => clearInterval(interval);
}, [workoutMode, activeWorkoutScreen, stretchStartTime]);

const amrapCompletedRef = useRef(false);
const lastEmomMinuteRef = useRef(-1);

useEffect(() => {
  if (
    activeWorkoutScreen === "amrap-active" ||
    activeWorkoutScreen === "emom-active" ||
    activeWorkoutScreen === "finisher-amrap" ||
    activeWorkoutScreen === "finisher-emom"
  ) {
    amrapCompletedRef.current = false;
  }
  if (
    activeWorkoutScreen === "emom-active" ||
    activeWorkoutScreen === "finisher-emom"
  ) {
    lastEmomMinuteRef.current = -1;
  }
}, [activeWorkoutScreen]);

useEffect(() => {
  const isEmomScreen =
    activeWorkoutScreen === "emom-active" ||
    activeWorkoutScreen === "finisher-emom";
  const isAmrapScreen =
    activeWorkoutScreen === "amrap-active" ||
    activeWorkoutScreen === "finisher-amrap";
  const isFinisherScreen = activeWorkoutScreen?.startsWith("finisher");

  if (
    !workoutMode ||
    (!isEmomScreen && !isAmrapScreen) ||
    isPausedWorkout
  ) {
    return;
  }

  if (!amrapEndsAtRef.current && amrapSecondsRemaining > 0) {
    amrapEndsAtRef.current = Date.now() + amrapSecondsRemaining * 1000;
  }

  const activeDay =
    data?.routines?.[selectedRoutine]?.days?.[selectedDay] || null;
  const finisher = isFinisherScreen ? getDayFinisher(activeDay) : null;
  const emomMinutes = isFinisherScreen
    ? Number(finisher?.durationMinutes) || 10
    : getEmomDurationMinutes(activeDay);
  const emomExercises = isFinisherScreen
    ? finisher?.exercises || []
    : activeDay?.exercises || [];

  const interval = setInterval(() => {
    const remaining = secondsUntil(amrapEndsAtRef.current);
    if (remaining === null) return;
    setAmrapSecondsRemaining(remaining);

    if (isEmomScreen) {
      const totalSecs = emomMinutes * 60;
      const elapsed = Math.max(0, totalSecs - remaining);
      const minuteIndex = Math.min(
        Math.floor(elapsed / 60),
        Math.max(0, emomMinutes - 1)
      );
      if (minuteIndex !== lastEmomMinuteRef.current) {
        if (lastEmomMinuteRef.current >= 0) {
          playTimerAlert();
        }
        lastEmomMinuteRef.current = minuteIndex;
        setActiveExerciseIndex(() => {
          const count = emomExercises.length || 0;
          if (count <= 0) return 0;
          return minuteIndex % count;
        });
        setAmrapCircuitsCompleted(Math.floor(elapsed / 60));
      }
    }

    if (remaining <= 0) {
      if (!amrapCompletedRef.current) {
        amrapCompletedRef.current = true;
        playTimerAlert();
        queueMicrotask(() => {
          if (isFinisherScreen) {
            void endAndSaveWorkout();
          } else if (isEmomScreen) {
            void endAndSaveEmomWorkout();
          } else {
            openAmrapPartialEntry();
          }
        });
      }
    }
  }, 250);

  return () => clearInterval(interval);
}, [
  workoutMode,
  activeWorkoutScreen,
  isPausedWorkout,
  data,
  selectedRoutine,
  selectedDay,
]);

const restCompletedRef = useRef(false);

useEffect(() => {
  if (
    activeWorkoutScreen === "rest-set" ||
    activeWorkoutScreen === "rest-exercise"
  ) {
    restCompletedRef.current = false;
  }
}, [activeWorkoutScreen]);

useEffect(() => {
  if (
    activeWorkoutScreen !== "rest-set" &&
    activeWorkoutScreen !== "rest-exercise"
  ) {
    return;
  }

  if (restPaused) {
    // Freeze remaining time while paused; re-arm deadline on resume.
    if (restEndsAtRef.current) {
      const remaining = secondsUntil(restEndsAtRef.current);
      if (remaining !== null) setRestSeconds(remaining);
      clearRestDeadline();
    }
    return;
  }

  if (!restEndsAtRef.current) {
    setRestSeconds((secs) => {
      const safe = Math.max(0, Number(secs) || 0);
      restEndsAtRef.current = Date.now() + safe * 1000;
      return safe;
    });
  }

  const interval = setInterval(() => {
    const remaining = secondsUntil(restEndsAtRef.current);
    if (remaining === null) return;
    setRestSeconds(remaining);
    if (remaining <= 0) {
      // Fire alert on the 1 → 0 tick so it isn't delayed by a later effect.
      if (!restCompletedRef.current) {
        restCompletedRef.current = true;
        playTimerAlert();
        queueMicrotask(() => {
          moveToNextWorkoutStep();
        });
      }
    }
  }, 250);

  return () => clearInterval(interval);
}, [activeWorkoutScreen, restPaused]);


const currentWeek = data?.routines?.[selectedRoutine] || null;

const hasData = currentWeek && currentWeek.days;

const currentDay =
  currentWeek?.days?.[selectedDay] || null;

const nextWorkoutIndex =
  selectedDay >= (currentWeek?.days?.length || 0)
    ? 0
    : selectedDay;

const displayedNextWorkout =
  (currentWeek?.days?.[nextWorkoutIndex]) || null;

const activeWeekKey = selectedRoutine;
const activeDayIndex = selectedDay;

const activeExercise =
  currentDay?.exercises?.[activeExerciseIndex] || null;

const activeSet =
  activeExercise?.sets[activeSetIndex];
const isLastSetOfExercise =
  activeExercise &&
  activeSetIndex === activeExercise.sets.length - 1;

const isLastExercise =
  (currentDay?.exercises?.length || 0) > 0 &&
  activeExerciseIndex === (currentDay?.exercises?.length || 0) - 1;

const isFinalSetOfWorkout =
  isLastSetOfExercise && isLastExercise;

const hasWeightField =
  activeSet?.plannedWeight !== "" &&
  activeSet?.plannedWeight !== null &&
  activeSet?.plannedWeight !== undefined;

  function updateSet(exerciseIndex, setIndex, field, value) {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

   const exercise =
  updated.routines?.[activeWeekKey]
    ?.days?.[activeDayIndex]
    ?.exercises?.[exerciseIndex];

if (!exercise) return prev;

const set = exercise.sets?.[setIndex];

if (!set) return prev;

set[field] = value;
    return updated;

  });
}

function handleAddWeek() {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

    const weekKeys = Object.keys(updated.routines);
    const lastWeekKey = weekKeys[weekKeys.length - 1];

    const lastWeek = updated.routines[lastWeekKey];
    const nextWeekNumber = Number(lastWeekKey) + 1;

    const newWeek = JSON.parse(JSON.stringify(lastWeek));

    newWeek.days.forEach((day) => {
      day.exercises.forEach((exercise) => {
        exercise.remarks = "";

        exercise.sets.forEach((set) => {
          set.actualWeight = undefined;
          set.actualReps = undefined;
        });
      });
    });

    updated.routines[nextWeekNumber] = newWeek;

    return updated;
  });

  setSelectedRoutine(String(Number(selectedRoutine) + 1));
  setSelectedDay(0);
}
function updateExerciseRemark(weekKey, dayIndex, exerciseIndex, value) {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

    updated.routines[weekKey].days[dayIndex].exercises[exerciseIndex].remarks = value;

    return updated;
  });
}
function handleAddExercise() {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

    updated.routines[activeWeekKey].days[activeDayIndex].exercises.push({
      name: "New Exercise",
      remarks: "",
sets: [
  {
    type: "Warm Up",
    plannedWeight: "",
    targetReps: "",
    actualWeight: undefined,
    actualReps: undefined,
  },
  {
    type: "Ramp Up",
    plannedWeight: "",
    targetReps: "",
    actualWeight: undefined,
    actualReps: undefined,
  },
  {
    type: "Working Set 1",
    plannedWeight: "",
    targetReps: "",
    actualWeight: undefined,
    actualReps: undefined,
  },
  {
    type: "Working Set 2",
    plannedWeight: "",
    targetReps: "",
    actualWeight: undefined,
    actualReps: undefined,
  },
],
    });

    return updated;
  });
}
function handleRemoveExercise(exerciseIndex) {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

    updated.routines[activeWeekKey].days[activeDayIndex].exercises.splice(
      exerciseIndex,
      1
    );

    return updated;
  });
}
function handleRemoveSet(exerciseIndex, setIndex) {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

    updated.routines[activeWeekKey].days[activeDayIndex].exercises[
      exerciseIndex
    ].sets.splice(setIndex, 1);

    return updated;
  });
}
function handleAddSet(exerciseIndex) {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

    const sets =
      updated.routines[activeWeekKey].days[activeDayIndex].exercises[exerciseIndex]
        .sets;

    const workingSets = sets.filter((set) =>
      set.type.startsWith("Working Set")
    ).length;

    sets.push({
      type: `Working Set ${workingSets + 1}`,
      plannedWeight: "",
      targetReps: "",
      actualWeight: undefined,
      actualReps: undefined,
    });

    return updated;
  });
}
function moveSet(exerciseIndex, setIndex, direction) {
  setData((prev) => {
    const updated = JSON.parse(JSON.stringify(prev));

    const sets =
      updated.routines[activeWeekKey].days[activeDayIndex].exercises[exerciseIndex]
        .sets;

    const newIndex = setIndex + direction;

    if (newIndex < 0 || newIndex >= sets.length) {
      return prev;
    }

    [sets[setIndex], sets[newIndex]] = [
      sets[newIndex],
      sets[setIndex],
    ];
    return updated;
  });
}
function startWorkout() {
  if (isPausedWorkout) {
    const confirmed = window.confirm(
      "You have a paused workout. Starting a new workout will discard that paused session. Continue?"
    );
    if (!confirmed) return;
  }

  playFootballWhistle();

  const day = data?.routines?.[selectedRoutine]?.days?.[selectedDay];
  const amrap = isAmrapDay(day);
  const emom = isEmomDay(day);
  const timed = isTimedCircuitDay(day);
  const durationSecs = getTimedCircuitDurationMinutes(day) * 60;

  setIsPausedWorkout(false);
  setWorkoutMode(true);
  setActiveWorkoutScreen(
    emom ? "emom-active" : amrap ? "amrap-active" : "active"
  );

  setActiveExerciseIndex(0);
  setActiveSetIndex(0);

  const now = Date.now();
  setWorkoutStartTime(now);
  setWorkoutSeconds(0);

  clearRestDeadline();
  setRestSeconds(60);
  setRestPaused(false);

  setSkippedSets(0);
  setAmrapCircuitsCompleted(0);
  lastEmomMinuteRef.current = -1;
  if (timed) {
    beginAmrapCountdown(durationSecs);
  } else {
    amrapEndsAtRef.current = null;
    setAmrapSecondsRemaining(0);
  }
  setAmrapPartialEntries(
    amrap
      ? (day?.exercises || []).map((exercise) => ({
          name: exercise.name,
          loggingMode: exercise.loggingMode || null,
          plannedWeight:
            exercise.sets?.[0]?.plannedWeight ??
            exercise.sets?.[0]?.weight ??
            "",
          targetReps:
            exercise.sets?.[0]?.targetReps ?? exercise.sets?.[0]?.reps ?? "",
          actualWeight: "",
          actualReps: "",
        }))
      : []
  );

  setCompletedWorkout(null);
  setCompletedWorkoutName("");
  setFinalWorkoutSeconds(0);

  setShowEndWorkoutConfirm(false);
}
function buildActiveWorkoutState({
  paused = isPausedWorkout,
  mode = workoutMode,
  screen = activeWorkoutScreen,
  seconds = workoutSeconds,
  rest = restSeconds,
  restIsPaused = restPaused,
  circuits = amrapCircuitsCompleted,
  amrapRemaining = amrapSecondsRemaining,
  partialEntries = amrapPartialEntries,
} = {}) {
  return {
    workoutMode: mode,
    activeWorkoutScreen: screen,
    activeExerciseIndex,
    activeSetIndex,
    workoutStartTime,
    workoutSeconds: seconds,
    restSeconds: rest,
    restPaused: restIsPaused,
    skippedSets,
    activeScreen,
    activeTab,
    finalWorkoutSeconds,
    isPaused: paused,
    pausedAt: paused ? Date.now() : null,
    amrapCircuitsCompleted: circuits,
    amrapSecondsRemaining: amrapRemaining,
    amrapPartialEntries: partialEntries,
  };
}

function openAmrapPartialEntry() {
  const day = data?.routines?.[selectedRoutine]?.days?.[selectedDay];
  setAmrapPartialEntries(
    (day?.exercises || []).map((exercise, index) => {
      const existing = amrapPartialEntries?.[index];
      return {
        name: exercise.name,
        loggingMode: exercise.loggingMode || null,
        plannedWeight:
          exercise.sets?.[0]?.plannedWeight ??
          exercise.sets?.[0]?.weight ??
          "",
        targetReps:
          exercise.sets?.[0]?.targetReps ?? exercise.sets?.[0]?.reps ?? "",
        actualWeight: existing?.actualWeight ?? "",
        actualReps: existing?.actualReps ?? "",
      };
    })
  );
  setActiveWorkoutScreen("amrap-partial");
}

function completeAmrapCircuit() {
  setAmrapCircuitsCompleted((prev) => prev + 1);
}

function undoAmrapCircuit() {
  setAmrapCircuitsCompleted((prev) => Math.max(0, prev - 1));
}

function updateAmrapPartialEntry(index, field, value) {
  setAmrapPartialEntries((prev) =>
    prev.map((entry, i) =>
      i === index ? { ...entry, [field]: value } : entry
    )
  );
}

function buildTimedCircuitRecord({
  type = "amrap",
  durationSeconds,
  partialEntries = [],
  roundsCompleted = amrapCircuitsCompleted,
} = {}) {
  const day = currentDay;
  const partial = (partialEntries || [])
    .map((entry) => ({
      name: entry.name,
      plannedWeight: entry.plannedWeight || "",
      targetReps: entry.targetReps || "",
      actualWeight: entry.actualWeight || "",
      actualReps: entry.actualReps || "",
    }))
    .filter(
      (entry) =>
        (entry.actualReps && entry.actualReps !== "" && entry.actualReps !== "0") ||
        (entry.actualWeight && entry.actualWeight !== "")
    );

  const routine = data?.routines?.[selectedRoutine];
  const durationMinutes =
    type === "emom"
      ? getEmomDurationMinutes(day)
      : getAmrapDurationMinutes(day);

  const circuit =
    (day?.exercises || []).length > 0
      ? (day.exercises || []).map((exercise) => ({
          name: exercise.name,
          plannedWeight:
            exercise.sets?.[0]?.plannedWeight ??
            exercise.sets?.[0]?.weight ??
            "",
          targetReps:
            exercise.sets?.[0]?.targetReps ??
            exercise.sets?.[0]?.reps ??
            "",
        }))
      : (amrapPartialEntries || []).map((entry) => ({
          name: entry.name,
          plannedWeight: entry.plannedWeight || "",
          targetReps: entry.targetReps || "",
        }));

  return {
    id: crypto.randomUUID(),
    saveKey: getLocalSaveKey(),
    date: new Date().toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
    week: selectedRoutine,
    routineName:
      String(routine?.name || "").trim() ||
      `Routine ${Number(selectedRoutine) + 1}`,
    day: day?.name || "",
    workoutType: day?.name || "",
    type,
    duration: formatTime(durationSeconds),
    durationSeconds: Math.max(0, durationSeconds),
    durationMinutes,
    circuitsCompleted: roundsCompleted,
    roundsCompleted,
    partialCircuit: type === "amrap" ? partial : [],
    circuit,
    exercises: [],
  };
}

function buildAmrapWorkoutRecord(durationSeconds, partialEntries) {
  return buildTimedCircuitRecord({
    type: "amrap",
    durationSeconds,
    partialEntries,
  });
}

function buildEmomWorkoutRecord(durationSeconds) {
  const plannedMinutes = getEmomDurationMinutes(currentDay);
  const rounds = Math.max(
    amrapCircuitsCompleted,
    Math.min(
      plannedMinutes,
      Math.floor(Math.max(0, durationSeconds) / 60)
    )
  );
  return buildTimedCircuitRecord({
    type: "emom",
    durationSeconds,
    roundsCompleted: rounds,
  });
}

async function endAndSaveTimedCircuitWorkout({
  type = "amrap",
  includePartial = false,
  partialEntries = amrapPartialEntries,
} = {}) {
  setEndWorkoutBusy(true);
  try {
    const plannedSecs = getTimedCircuitDurationMinutes(currentDay) * 60;
    const durationSeconds = workoutStartTime
      ? Math.floor((Date.now() - workoutStartTime) / 1000)
      : plannedSecs - amrapSecondsRemaining;

    const workoutRecord =
      type === "emom"
        ? buildEmomWorkoutRecord(Math.max(0, durationSeconds))
        : buildAmrapWorkoutRecord(
            Math.max(0, durationSeconds),
            includePartial ? partialEntries : []
          );

    const nextHistory = [
      workoutRecord,
      ...workoutHistory.filter(
        (item) =>
          !(
            item.saveKey === workoutRecord.saveKey &&
            item.week === workoutRecord.week &&
            item.day === workoutRecord.day
          )
      ),
    ];

    const nextDay =
      selectedDay >= (currentWeek?.days?.length || 0) - 1
        ? 0
        : selectedDay + 1;

    const nextData = clearDayProgress(data, selectedRoutine, nextDay);
    const nextActiveWorkoutState = buildActiveWorkoutState({
      paused: false,
      mode: true,
      screen: "stretch",
      seconds: Math.max(0, durationSeconds),
      circuits: amrapCircuitsCompleted,
      amrapRemaining: 0,
      partialEntries: includePartial ? partialEntries : [],
    });

    await persistWorkoutCloudPayload({
      nextData,
      nextHistory,
      nextSelectedDay: nextDay,
      nextActiveWorkoutState,
    });

    setData(nextData);
    setWorkoutHistory(nextHistory);
    setSelectedDay(nextDay);
    setCompletedWorkoutName(
      formatHistorySessionTitle(workoutRecord, nextData?.routines)
    );
    setCompletedWorkout(workoutRecord);
    setCompletedStretch(null);
    setFinalWorkoutSeconds(Math.max(0, durationSeconds));
    setWorkoutStartTime(null);
    setIsPausedWorkout(false);
    setRestPaused(false);
    setStretchOnlyMode(false);
    setStretchRoutineName("");
    setStretchSeconds(0);
    setStretchStartTime(Date.now());
    setWorkoutMode(true);
    setActiveWorkoutScreen("stretch");
    unlockWorkoutAudio();
    setAmrapSecondsRemaining(0);
    setShowEndWorkoutConfirm(false);
    playFootballWhistle();
  } catch (err) {
    console.error(`End and save ${type.toUpperCase()} failed`, err);
    alert(
      `Could not save ${type.toUpperCase()} workout to the cloud. Please try again.`
    );
  } finally {
    setEndWorkoutBusy(false);
  }
}

async function endAndSaveAmrapWorkout(options = {}) {
  return endAndSaveTimedCircuitWorkout({ type: "amrap", ...options });
}

async function endAndSaveEmomWorkout(options = {}) {
  return endAndSaveTimedCircuitWorkout({ type: "emom", ...options });
}

async function persistWorkoutCloudPayload({
  nextData = data,
  nextHistory = workoutHistory,
  nextSelectedRoutine = selectedRoutine,
  nextSelectedDay = selectedDay,
  nextActiveWorkoutState,
}) {
  const payload = {
    workoutPlans: nextData,
    workoutHistory: nextHistory,
    activeWorkoutState: nextActiveWorkoutState,
    selectedRoutine: nextSelectedRoutine,
    selectedDay: nextSelectedDay,
    exportDate: new Date().toISOString(),
    version: 1,
  };

  if (isCloudWriteFrozen()) {
    console.warn(
      "🧊 Cloud write frozen — workout saved locally only (Supabase not updated)"
    );
    return payload;
  }

  const { error } = await supabase
    .from("workout_data")
    .update({ data: payload })
    .eq("user_id", "default-user");

  if (error) throw error;
  return payload;
}

function fillSetActualsIfEmpty(set) {
  if (!set) return;
  if (set.actualReps === undefined || set.actualReps === "") {
    set.actualReps = set.targetReps ?? set.reps ?? "";
  }
  if (set.actualWeight === undefined || set.actualWeight === "") {
    set.actualWeight = set.plannedWeight ?? set.weight ?? "";
  }
}

/** Commit actuals for every set completed so far (plus current when requested). */
function commitProgressActuals(
  sourceData,
  { includeCurrent = true, upToExerciseIndex, upToSetIndex } = {}
) {
  const updated = JSON.parse(JSON.stringify(sourceData));
  const day = updated?.routines?.[selectedRoutine]?.days?.[selectedDay];
  if (!day?.exercises) return updated;

  const exLimit =
    upToExerciseIndex === undefined ? activeExerciseIndex : upToExerciseIndex;
  const setLimit =
    upToSetIndex === undefined ? activeSetIndex : upToSetIndex;

  day.exercises.forEach((exercise, exIdx) => {
    (exercise.sets || []).forEach((set, setIdx) => {
      const beforeExercise = exIdx < exLimit;
      const earlierSet = exIdx === exLimit && setIdx < setLimit;
      const currentSet =
        includeCurrent && exIdx === exLimit && setIdx === setLimit;
      if (beforeExercise || earlierSet || currentSet) {
        fillSetActualsIfEmpty(set);
      }
    });
  });

  return updated;
}

function commitCurrentSetActuals(sourceData) {
  return commitProgressActuals(sourceData, { includeCurrent: true });
}

function clearDayProgress(sourceData, routineKey, dayIndex) {
  const updated = JSON.parse(JSON.stringify(sourceData));
  const day = updated?.routines?.[routineKey]?.days?.[dayIndex];
  if (!day?.exercises) return updated;

  day.exercises.forEach((exercise) => {
    exercise.remarks = "";
    (exercise.sets || []).forEach((set) => {
      set.actualWeight = undefined;
      set.actualReps = undefined;
    });
  });

  return updated;
}

function buildWorkoutRecordFromData(sourceData, durationSeconds) {
  const day = sourceData?.routines?.[selectedRoutine]?.days?.[selectedDay];
  const routine = sourceData?.routines?.[selectedRoutine];

  return {
    id: crypto.randomUUID(),
    saveKey: getLocalSaveKey(),
    date: new Date().toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
    week: selectedRoutine,
    routineName:
      String(routine?.name || "").trim() ||
      `Routine ${Number(selectedRoutine) + 1}`,
    day: day?.name || currentDay?.name || "",
    workoutType: day?.name || currentDay?.name || "",
    type: "workout",
    duration: formatTime(durationSeconds),
    durationSeconds: Math.max(0, durationSeconds),
    exercises: (day?.exercises || [])
      .map((exercise) => ({
        name: exercise.name,
        remarks: exercise.remarks || "",
        sets: (exercise.sets || [])
          .filter(
            (set) =>
              (set.actualWeight && set.actualWeight !== "") ||
              (set.actualReps && set.actualReps !== "")
          )
          .map((set) => ({
            type: set.type,
            plannedWeight: set.plannedWeight,
            targetReps: set.targetReps,
            actualWeight: set.actualWeight || "",
            actualReps: set.actualReps || "",
          })),
      }))
      .filter((exercise) => exercise.sets.length > 0),
  };
}

async function pauseAndExitWorkout() {
  setEndWorkoutBusy(true);
  try {
    const nextActiveWorkoutState = buildActiveWorkoutState({
      paused: true,
      mode: false,
      restIsPaused: true,
    });

    await persistWorkoutCloudPayload({
      nextActiveWorkoutState,
    });

    setIsPausedWorkout(true);
    setRestPaused(true);
    setWorkoutMode(false);
    setShowEndWorkoutConfirm(false);
  } catch (err) {
    console.error("Pause workout failed", err);
    alert("Could not save paused workout to the cloud. Please try again.");
  } finally {
    setEndWorkoutBusy(false);
  }
}

async function endAndSaveWorkout() {
  if (isEmomDay(currentDay) || activeWorkoutScreen?.startsWith("emom")) {
    await endAndSaveEmomWorkout();
    return;
  }
  if (isAmrapDay(currentDay) || activeWorkoutScreen?.startsWith("amrap")) {
    await endAndSaveAmrapWorkout({
      includePartial: activeWorkoutScreen === "amrap-partial",
      partialEntries: amrapPartialEntries,
    });
    return;
  }

  setEndWorkoutBusy(true);
  try {
    const durationSeconds = workoutStartTime
      ? Math.floor((Date.now() - workoutStartTime) / 1000)
      : workoutSeconds;

    const dataWithProgress = commitProgressActuals(data, {
      includeCurrent: true,
    });
    const workoutRecord = buildWorkoutRecordFromData(
      dataWithProgress,
      durationSeconds
    );

    const finisher = getDayFinisher(currentDay);
    if (finisher && activeWorkoutScreen?.startsWith("finisher")) {
      const circuit = (finisher.exercises || []).map((exercise) => ({
        name: exercise.name,
        plannedWeight:
          exercise.sets?.[0]?.plannedWeight ??
          exercise.sets?.[0]?.weight ??
          "",
        targetReps:
          exercise.sets?.[0]?.targetReps ?? exercise.sets?.[0]?.reps ?? "",
      }));
      workoutRecord.finisher = {
        mode: finisher.mode,
        durationMinutes: finisher.durationMinutes,
        circuitsCompleted: amrapCircuitsCompleted,
        roundsCompleted: amrapCircuitsCompleted,
        circuit,
        partialCircuit: [],
      };
    }

    const nextHistory = [
      workoutRecord,
      ...workoutHistory.filter(
        (item) =>
          !(
            item.saveKey === workoutRecord.saveKey &&
            item.week === workoutRecord.week &&
            item.day === workoutRecord.day
          )
      ),
    ];

    const nextDay =
      selectedDay >= (currentWeek?.days?.length || 0) - 1
        ? 0
        : selectedDay + 1;

    const nextData = clearDayProgress(
      dataWithProgress,
      selectedRoutine,
      nextDay
    );

    const nextActiveWorkoutState = buildActiveWorkoutState({
      paused: false,
      mode: true,
      screen: "stretch",
      seconds: durationSeconds,
      restIsPaused: false,
    });

    await persistWorkoutCloudPayload({
      nextData,
      nextHistory,
      nextSelectedDay: nextDay,
      nextActiveWorkoutState,
    });

    setData(nextData);
    setWorkoutHistory(nextHistory);
    setSelectedDay(nextDay);
    setCompletedWorkoutName(
      formatHistorySessionTitle(workoutRecord, nextData?.routines)
    );
    setCompletedWorkout(workoutRecord);
    setCompletedStretch(null);
    setFinalWorkoutSeconds(durationSeconds);
    setWorkoutStartTime(null);
    setIsPausedWorkout(false);
    setRestPaused(false);
    setStretchOnlyMode(false);
    setStretchRoutineName("");
    setStretchSeconds(0);
    setStretchStartTime(Date.now());
    setWorkoutMode(true);
    setActiveWorkoutScreen("stretch");
    unlockWorkoutAudio();
    setExpandedExerciseIndex(null);
    setShowEndWorkoutConfirm(false);
    playFootballWhistle();
  } catch (err) {
    console.error("End and save workout failed", err);
    alert("Could not save workout progress to the cloud. Please try again.");
  } finally {
    setEndWorkoutBusy(false);
  }
}

function getTodaySaveKey() {
  return getLocalSaveKey();
}

function beginStretchSession({ only = false } = {}) {
  unlockWorkoutAudio();
  setStretchOnlyMode(Boolean(only));
  setStretchRoutineName("");
  setStretchSeconds(0);
  setStretchStartTime(Date.now());
  setCompletedStretch(null);
  setWorkoutMode(true);
  setActiveWorkoutScreen("stretch");
  setActiveTab("workout");
  setActiveScreen("app");
}

function startStretchOnly() {
  beginStretchSession({ only: true });
}

async function finishStretchSession() {
  setEndWorkoutBusy(true);
  try {
    const seconds = stretchStartTime
      ? Math.floor((Date.now() - stretchStartTime) / 1000)
      : stretchSeconds;
    const safeSeconds = Math.max(0, seconds);
    const name = stretchRoutineName.trim() || "Stretch / Mobility";
    const stretchEntry = createStretchEntry(getTodaySaveKey(), {
      name,
      duration: formatDurationSeconds(safeSeconds),
      durationSeconds: safeSeconds,
    });

    const nextNames = rememberStretchRoutineName(name, stretchRoutineNames);
    const nextHistory = upsertDayStretch(workoutHistory, stretchEntry);
    const nextActiveWorkoutState = buildActiveWorkoutState({
      paused: false,
      mode: stretchOnlyMode ? false : true,
      screen: stretchOnlyMode ? null : "summary",
      seconds: finalWorkoutSeconds,
      restIsPaused: false,
    });

    await persistWorkoutCloudPayload({
      nextHistory,
      nextActiveWorkoutState,
    });

    setStretchRoutineNames(nextNames);
    setWorkoutHistory(nextHistory);
    setCompletedStretch(stretchEntry);
    setStretchSeconds(safeSeconds);
    setStretchStartTime(null);
    setStretchRoutineName("");

    if (stretchOnlyMode) {
      setStretchOnlyMode(false);
      setWorkoutMode(false);
      setActiveWorkoutScreen(null);
      setActiveScreen("landing");
    } else {
      setWorkoutMode(true);
      setActiveWorkoutScreen("summary");
    }
  } catch (err) {
    console.error("Finish stretch failed", err);
    alert("Could not save stretch to the cloud. Please try again.");
  } finally {
    setEndWorkoutBusy(false);
  }
}

async function skipStretchSession() {
  setEndWorkoutBusy(true);
  try {
    setCompletedStretch(null);
    setStretchSeconds(0);
    setStretchStartTime(null);
    setStretchRoutineName("");

    if (stretchOnlyMode) {
      const nextActiveWorkoutState = buildActiveWorkoutState({
        paused: false,
        mode: false,
        screen: null,
      });
      await persistWorkoutCloudPayload({ nextActiveWorkoutState });
      setStretchOnlyMode(false);
      setWorkoutMode(false);
      setActiveWorkoutScreen(null);
      setActiveScreen("landing");
      return;
    }

    const nextActiveWorkoutState = buildActiveWorkoutState({
      paused: false,
      mode: true,
      screen: "summary",
      seconds: finalWorkoutSeconds,
    });
    await persistWorkoutCloudPayload({ nextActiveWorkoutState });
    setWorkoutMode(true);
    setActiveWorkoutScreen("summary");
  } catch (err) {
    console.error("Skip stretch failed", err);
    alert("Could not continue. Please try again.");
  } finally {
    setEndWorkoutBusy(false);
  }
}

async function endAndDiscardWorkout() {
  setEndWorkoutBusy(true);
  try {
    const nextData = clearDayProgress(data, selectedRoutine, selectedDay);
    const nextActiveWorkoutState = buildActiveWorkoutState({
      paused: false,
      mode: false,
      screen: null,
      seconds: 0,
      rest: 60,
      restIsPaused: false,
    });

    await persistWorkoutCloudPayload({
      nextData,
      nextActiveWorkoutState,
    });

    setData(nextData);
    setIsPausedWorkout(false);
    setRestPaused(false);
    setWorkoutMode(false);
    setActiveWorkoutScreen(null);
    setActiveExerciseIndex(0);
    setActiveSetIndex(0);
    setWorkoutSeconds(0);
    setRestSeconds(60);
    setSkippedSets(0);
    setWorkoutStartTime(null);
    setCompletedWorkout(null);
    setCompletedWorkoutName("");
    setFinalWorkoutSeconds(0);
    setAmrapCircuitsCompleted(0);
    setAmrapSecondsRemaining(0);
    setAmrapPartialEntries([]);
    setExpandedExerciseIndex(null);
    setShowEndWorkoutConfirm(false);
    playFootballWhistle();
  } catch (err) {
    console.error("Discard workout failed", err);
    alert("Could not discard workout in the cloud. Please try again.");
  } finally {
    setEndWorkoutBusy(false);
  }
}

function handleFinishWorkout() {
  if (isEmomDay(currentDay) || activeWorkoutScreen?.startsWith("emom")) {
    void endAndSaveEmomWorkout();
    return;
  }
  if (isAmrapDay(currentDay) || activeWorkoutScreen?.startsWith("amrap")) {
    void endAndSaveAmrapWorkout({
      includePartial: activeWorkoutScreen === "amrap-partial",
      partialEntries: amrapPartialEntries,
    });
    return;
  }
  void endAndSaveWorkout();
}

function finishAmrapWithPartial() {
  void endAndSaveAmrapWorkout({
    includePartial: true,
    partialEntries: amrapPartialEntries,
  });
}

function finishAmrapWithoutPartial() {
  void endAndSaveAmrapWorkout({
    includePartial: false,
    partialEntries: [],
  });
}
function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
function startFinisherSession() {
  const finisher = getDayFinisher(currentDay);
  if (!finisher || !(finisher.exercises || []).length) return false;

  const committed = commitProgressActuals(data, { includeCurrent: true });
  setData(committed);

  clearRestDeadline();
  setRestPaused(false);
  setAmrapCircuitsCompleted(0);
  lastEmomMinuteRef.current = -1;
  setActiveExerciseIndex(0);
  setActiveSetIndex(0);

  const durationSecs = Math.max(1, Number(finisher.durationMinutes) || 10) * 60;
  beginAmrapCountdown(durationSecs);

  if (finisher.mode === "emom") {
    setAmrapPartialEntries([]);
    setActiveWorkoutScreen("finisher-emom");
  } else {
    setAmrapPartialEntries(
      (finisher.exercises || []).map((exercise) => ({
        name: exercise.name,
        loggingMode: exercise.loggingMode || null,
        plannedWeight:
          exercise.sets?.[0]?.plannedWeight ??
          exercise.sets?.[0]?.weight ??
          "",
        targetReps:
          exercise.sets?.[0]?.targetReps ?? exercise.sets?.[0]?.reps ?? "",
        actualWeight: "",
        actualReps: "",
      }))
    );
    setActiveWorkoutScreen("finisher-amrap");
  }

  playFootballWhistle();
  return true;
}

function advanceWorkout() {
  if (activeSet) {
    setData(
      commitProgressActuals(data, {
        includeCurrent: true,
      })
    );
  }
  const isFinalSet = isFinalSetOfWorkout;
  const isLastSet = isLastSetOfExercise;

  if (isFinalSet) {
    if (startFinisherSession()) return;
    handleFinishWorkout();
    return;
  }

  if (isLastSet) {
    beginRestCountdown(60);
    setActiveWorkoutScreen("rest-exercise");
    return;
  }

  beginRestCountdown(60);
  setActiveWorkoutScreen("rest-set");
}
function skipExercise() {
  const remainingSets = Math.max(
    0,
    (activeExercise?.sets?.length || 0) - activeSetIndex
  );
  if (remainingSets > 0) {
    setSkippedSets((prev) => prev + remainingSets);
  }

  if (isLastExercise) {
    if (startFinisherSession()) return;
    handleFinishWorkout();
    return;
  }

  beginRestCountdown(60);
  setActiveWorkoutScreen("rest-exercise");
}

function moveToNextWorkoutStep() {
  if (activeWorkoutScreen === "rest-exercise") {
    setActiveExerciseIndex((prev) =>
      Math.min(prev + 1, Math.max(0, (currentDay?.exercises?.length || 1) - 1))
    );
    setActiveSetIndex(0);
    clearRestDeadline();
    setRestPaused(false);
    setActiveWorkoutScreen("active");
    return;
  }

  if (activeWorkoutScreen === "rest-set") {
    setActiveSetIndex((prev) => {
      const maxIndex = Math.max(0, (activeExercise?.sets?.length || 1) - 1);
      return Math.min(prev + 1, maxIndex);
    });
    clearRestDeadline();
    setRestPaused(false);
    setActiveWorkoutScreen("active");
    return;
  }

  if (isLastSetOfExercise) {
    beginRestCountdown(60);
    setActiveWorkoutScreen("rest-exercise");
  } else {
    beginRestCountdown(60);
    setActiveWorkoutScreen("rest-set");
  }
}

syncTimersRef.current = () => {
  const s = sessionRef.current;
  if (!s.workoutMode || s.isPausedWorkout) return;

  if (
    s.workoutStartTime &&
    s.activeWorkoutScreen !== "summary" &&
    s.activeWorkoutScreen !== "stretch" &&
    s.activeWorkoutScreen !== "amrap-partial"
  ) {
    const resting =
      s.activeWorkoutScreen === "rest-set" ||
      s.activeWorkoutScreen === "rest-exercise";
    if (!(resting && s.restPaused)) {
      setWorkoutSeconds(
        Math.max(0, Math.floor((Date.now() - s.workoutStartTime) / 1000))
      );
    }
  }

  if (s.activeWorkoutScreen === "stretch" && s.stretchStartTime) {
    setStretchSeconds(
      Math.max(0, Math.floor((Date.now() - s.stretchStartTime) / 1000))
    );
  }

  if (
    (s.activeWorkoutScreen === "rest-set" ||
      s.activeWorkoutScreen === "rest-exercise") &&
    !s.restPaused
  ) {
    if (!restEndsAtRef.current && s.restSeconds > 0) {
      restEndsAtRef.current = Date.now() + s.restSeconds * 1000;
    }
    const remaining = secondsUntil(restEndsAtRef.current);
    if (remaining !== null) {
      setRestSeconds(remaining);
      if (remaining <= 0 && !restCompletedRef.current) {
        restCompletedRef.current = true;
        playTimerAlert();
        queueMicrotask(() => moveToNextWorkoutStep());
      }
    }
  }

  if (
    s.activeWorkoutScreen === "amrap-active" ||
    s.activeWorkoutScreen === "emom-active" ||
    s.activeWorkoutScreen === "finisher-amrap" ||
    s.activeWorkoutScreen === "finisher-emom"
  ) {
    if (!amrapEndsAtRef.current && s.amrapSecondsRemaining > 0) {
      amrapEndsAtRef.current = Date.now() + s.amrapSecondsRemaining * 1000;
    }
    const remaining = secondsUntil(amrapEndsAtRef.current);
    if (remaining !== null) {
      setAmrapSecondsRemaining(remaining);
      if (remaining <= 0 && !amrapCompletedRef.current) {
        amrapCompletedRef.current = true;
        playTimerAlert();
        queueMicrotask(() => {
          if (
            s.activeWorkoutScreen === "finisher-amrap" ||
            s.activeWorkoutScreen === "finisher-emom"
          ) {
            void endAndSaveWorkout();
          } else if (s.activeWorkoutScreen === "emom-active") {
            void endAndSaveEmomWorkout();
          } else {
            openAmrapPartialEntry();
          }
        });
      }
    }
  }
};

if (activeScreen === "landing") {
  return (
<LandingPage
  setActiveTab={setActiveTab}
  setActiveScreen={setActiveScreen}
  setSettingsSource={setSettingsSource}
  startStretchOnly={startStretchOnly}
/>
  );
}
if (!isDataLoaded) 
  {return (
  <div className="min-h-screen flex items-center justify-center text-white">
    Loading...
  </div>
);
  }
  console.log("APP WORKOUT HISTORY:", workoutHistory);
  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden text-white app-safe">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-black"
        style={{
          backgroundImage: `url(${appBackground})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
          opacity: activeTab === "repo" ? 0.12 : 1,
          transition: "opacity 200ms ease",
        }}
      />
<div
  className={`
    relative z-10
    flex min-h-0 flex-1 flex-col
    transition-all duration-250 ease-out
    ${isTransitioning
      ? transitionDirection === "forward"
        ? "opacity-0 translate-x-[-80px]"
        : "opacity-0 translate-x-[80px]"
      : "opacity-100 translate-x-0"
    }
  `}
>
  <div className="mx-auto flex w-full max-w-md min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain px-3 pb-3 pt-1 sm:px-4">

{activeTab === "history" ? (
<HistoryPage
    workoutHistory={workoutHistory}
    expandedHistoryIndex={expandedHistoryIndex}
    setExpandedHistoryIndex={setExpandedHistoryIndex}
    setWorkoutHistory={setWorkoutHistory}
    setActiveScreen={setActiveScreen}
    setActiveTab={setActiveTab}
    navigateWithTransition={navigateWithTransition}
    routines={data.routines}
  />
) : activeTab === "analytics" ? (
  <AnalyticsPage
    workoutHistory={workoutHistory}
    setActiveScreen={setActiveScreen}
    setActiveTab={setActiveTab}
  />
) : activeTab === "repo" ? (
  <ExerciseRepoPage
    data={data}
    setData={setData}
    setActiveScreen={setActiveScreen}
  />
) : activeTab === "settings" ? (
  <SettingsPage
    data={data}
    setData={setData} 
    workoutHistory={workoutHistory}
    selectedRoutine={selectedRoutine}
    setSelectedRoutine={setSelectedRoutine}
    selectedDay={selectedDay}
    setActiveScreen={setActiveScreen}
    setActiveTab={setActiveTab}
    settingsSource={settingsSource}
    setSettingsSource={setSettingsSource}
    navigateWithTransition={navigateWithTransition}
    onUnsavedChange={handleSettingsUnsavedChange}
  />
) : activeTab === "workout" && !workoutMode ? (
<WorkoutPreviewPage
  data={data}
  selectedRoutine={selectedRoutine}
  setSelectedRoutine={setSelectedRoutine}
  selectedDay={selectedDay}
  setSelectedDay={setSelectedDay}
  startWorkout={startWorkout}
  setActiveTab={setActiveTab}
  setSettingsSource={setSettingsSource}
  setActiveScreen={setActiveScreen}
  navigateWithTransition={navigateWithTransition}
  setActiveExerciseIndex={setActiveExerciseIndex}
  setActiveSetIndex={setActiveSetIndex}
  setWorkoutSeconds={setWorkoutSeconds}
  setRestSeconds={setRestSeconds}
  setRestPaused={setRestPaused}
  setWorkoutMode={setWorkoutMode}
  setActiveWorkoutScreen={setActiveWorkoutScreen}
  isPausedWorkout={isPausedWorkout}
  setIsPausedWorkout={setIsPausedWorkout}
/>
) : (
  <WorkoutPage {...{
    startWorkout,
    advanceWorkout,
    workoutMode,
    isPausedWorkout,
    setIsPausedWorkout,
    activeWorkoutScreen,
    activeTab,
    setActiveTab,
    workoutHistory,
    showLastWorkout,
    setShowLastWorkout,
    displayedNextWorkout,
    currentDay,
    activeExerciseIndex,
    activeSetIndex,
    activeExercise,
    activeSet,
    hasWeightField,
    updateSet,
    setActiveSetIndex,
    setActiveExerciseIndex,
    setWorkoutMode,
    setShowEndWorkoutConfirm,
    isFinalSetOfWorkout,
    isLastSetOfExercise,
    skipExercise,
    setRestSeconds,
    adjustRestCountdown,
    setRestPaused,
    setSkippedSets,
    formatTime,
    workoutSeconds,
    restSeconds,
    restPaused,
    moveToNextWorkoutStep,
    activeWeekKey,
    activeDayIndex,
    updateExerciseRemark,
    completedWorkoutName,
    finalWorkoutSeconds,
    completedWorkout,
    completedStretch,
    stretchSeconds,
    stretchRoutineName,
    setStretchRoutineName,
    stretchRoutineNames,
    stretchOnlyMode,
    finishStretchSession,
    skipStretchSession,
    setActiveScreen,
    setExpandedExerciseIndex,
    expandedExerciseIndex,
    data,
    setData,
    handleAddSet,
    handleRemoveExercise,
    moveSet,
    handleRemoveSet,
    handleAddExercise,
    setWorkoutStartTime,
    setWorkoutSeconds,
    setActiveWorkoutScreen,
    workoutStartTime,
    showEndWorkoutConfirm,
    handleFinishWorkout,
    pauseAndExitWorkout,
    endAndSaveWorkout,
    endAndDiscardWorkout,
    endWorkoutBusy,
    setWorkoutHistory,
    expandedHistoryIndex,
    setExpandedHistoryIndex,
    amrapCircuitsCompleted,
    amrapSecondsRemaining,
    amrapPartialEntries,
    completeAmrapCircuit,
    undoAmrapCircuit,
    updateAmrapPartialEntry,
    openAmrapPartialEntry,
    finishAmrapWithPartial,
    finishAmrapWithoutPartial,
  }} />
)}
    </div>
  </div>
</div>
);}

export default App;