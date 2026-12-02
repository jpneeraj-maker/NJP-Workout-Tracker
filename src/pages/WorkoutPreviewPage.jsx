import { useState, useEffect, useRef } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { resolveExerciseImage } from "../exerciseCatalog";
import { playFootballWhistle } from "../sounds";
import {
  getAmrapDurationMinutes,
  getDayFinisher,
  getEmomDurationMinutes,
  isAmrapDay,
  isEmomDay,
} from "../schema";

const LAST_DAYS_KEY = "routine-last-days";

function readLastDays() {
  try {
    return JSON.parse(localStorage.getItem(LAST_DAYS_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeLastDay(routineKey, day) {
  const map = readLastDays();
  map[String(routineKey)] = day;
  localStorage.setItem(LAST_DAYS_KEY, JSON.stringify(map));
}

function getRoutineName(routines, routineKey) {
  return (
    routines?.[routineKey]?.name || `Routine ${Number(routineKey) + 1}`
  );
}

function getSetWeight(set) {
  return set?.actualWeight || set?.plannedWeight || set?.weight || "";
}

function getSetReps(set) {
  return set?.actualReps || set?.targetReps || set?.reps || "";
}

function isWarmOrRamp(set) {
  const type = String(set?.type || "").toLowerCase();
  return type.includes("warm") || type.includes("ramp");
}

function getExerciseSummary(exercise) {
  const sets = exercise?.sets || [];
  const setCount = sets.length;
  if (!setCount) return "No sets";

  let topWeight = null;
  for (const set of sets) {
    const weight = Number(getSetWeight(set));
    if (!Number.isFinite(weight)) continue;
    if (topWeight === null || weight > topWeight) topWeight = weight;
  }

  if (topWeight === null) {
    return `${setCount} ${setCount === 1 ? "set" : "sets"}`;
  }

  return `${setCount} ${setCount === 1 ? "set" : "sets"} · ${topWeight}kg top`;
}

export default function WorkoutPreviewPage(props) {
  const {
    data,
    selectedRoutine,
    setSelectedRoutine,
    selectedDay,
    setSelectedDay,
    setActiveTab,
    setSettingsSource,
    setActiveScreen,
    startWorkout,
    setActiveExerciseIndex,
    setActiveSetIndex,
    setWorkoutSeconds,
    setRestSeconds,
    setRestPaused,
    setWorkoutMode,
    setActiveWorkoutScreen,
    isPausedWorkout,
    setIsPausedWorkout,
  } = props;
  const currentRoutine = data?.routines?.[selectedRoutine];
  const currentDay = currentRoutine?.days?.[selectedDay];
  const routineKeys = Object.keys(data?.routines || {});
  const selectedRoutineName = getRoutineName(data?.routines, selectedRoutine);

  const [expandedExerciseIndex, setExpandedExerciseIndex] = useState(null);
  const [transitionDirection, setTransitionDirection] = useState("forward");
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [routineMenuOpen, setRoutineMenuOpen] = useState(false);
  const routineMenuRef = useRef(null);

  useEffect(() => {
    writeLastDay(selectedRoutine, selectedDay);
  }, [selectedRoutine, selectedDay]);

  useEffect(() => {
    if (!routineMenuOpen) return;

    function handlePointerDown(event) {
      if (!routineMenuRef.current?.contains(event.target)) {
        setRoutineMenuOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") setRoutineMenuOpen(false);
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [routineMenuOpen]);

  function navigateWithTransition(callback, direction = "forward") {
    setTransitionDirection(direction);
    setIsTransitioning(true);

    setTimeout(() => {
      callback();
      setIsTransitioning(false);
    }, 250);
  }

  function switchRoutine(routineKey) {
    if (String(routineKey) === String(selectedRoutine)) {
      setRoutineMenuOpen(false);
      return;
    }

    if (isPausedWorkout) {
      const confirmed = window.confirm(
        "You have a paused workout. Switching routines may leave that session out of sync. Switch anyway?"
      );
      if (!confirmed) return;
    }

    writeLastDay(selectedRoutine, selectedDay);

    const lastDays = readLastDays();
    const dayCount = data?.routines?.[routineKey]?.days?.length || 0;
    const remembered = Number(lastDays[String(routineKey)]);
    const nextDay =
      Number.isFinite(remembered) && remembered >= 0 && remembered < dayCount
        ? remembered
        : 0;

    setSelectedRoutine(String(routineKey));
    setSelectedDay(nextDay);
    setRoutineMenuOpen(false);
  }

  function openRoutineEditor() {
    setRoutineMenuOpen(false);
    navigateWithTransition(() => {
      setSettingsSource("preview");
      setActiveTab("settings");
    }, "forward");
  }

  function resumePausedWorkout() {
    const saved = JSON.parse(
      localStorage.getItem("active-workout-state") || "null"
    );

    if (saved?.selectedRoutine !== undefined) {
      setSelectedRoutine(saved.selectedRoutine);
    }
    if (saved?.selectedDay !== undefined) {
      setSelectedDay(saved.selectedDay);
    }
    if (saved?.activeExerciseIndex !== undefined) {
      setActiveExerciseIndex(saved.activeExerciseIndex);
    }
    if (saved?.activeSetIndex !== undefined) {
      setActiveSetIndex(saved.activeSetIndex);
    }
    if (saved?.workoutSeconds !== undefined) {
      setWorkoutSeconds(Number(saved.workoutSeconds) || 0);
    }
    if (saved?.restSeconds !== undefined) {
      setRestSeconds(saved.restSeconds || 0);
    }

    setRestPaused(false);
    setIsPausedWorkout(false);
    setActiveWorkoutScreen(saved?.activeWorkoutScreen || "active");
    setActiveTab("workout");
    setWorkoutMode(true);
    if (saved?.workoutStartTime) {
      const elapsed = Math.max(
        0,
        Math.floor((Date.now() - Number(saved.workoutStartTime)) / 1000)
      );
      setWorkoutSeconds(elapsed);
    }
    playFootballWhistle();
  }

  const startLabel = isAmrapDay(currentDay)
    ? "Start AMRAP"
    : isEmomDay(currentDay)
      ? "Start EMOM"
      : "Start Workout";

  const dayMeta = currentDay ? (
    <>
      {currentDay.name}
      <span className="text-white/25"> · </span>
      {isAmrapDay(currentDay) ? (
        <>
          AMRAP {getAmrapDurationMinutes(currentDay)} min
          <span className="text-white/25"> · </span>
          {currentDay.exercises?.length || 0} in circuit
        </>
      ) : isEmomDay(currentDay) ? (
        <>
          EMOM {getEmomDurationMinutes(currentDay)} min
          <span className="text-white/25"> · </span>
          {currentDay.exercises?.length || 0} in circuit
        </>
      ) : (
        <>
          {currentDay.exercises?.length || 0}{" "}
          {(currentDay.exercises?.length || 0) === 1 ? "exercise" : "exercises"}
          {getDayFinisher(currentDay) ? (
            <>
              <span className="text-white/25"> · </span>
              {String(getDayFinisher(currentDay).mode).toUpperCase()} finisher{" "}
              {getDayFinisher(currentDay).durationMinutes} min
            </>
          ) : null}
        </>
      )}
    </>
  ) : null;

  const detailIndex =
    expandedExerciseIndex ??
    (currentDay?.exercises?.length ? 0 : null);
  const detailExercise =
    detailIndex == null ? null : currentDay?.exercises?.[detailIndex] || null;
  const detailImage = detailExercise
    ? resolveExerciseImage(detailExercise, data, {
        routineName: selectedRoutineName,
      })
    : null;
  const detailSets = detailExercise?.sets || [];

  function renderSetChips(sets, { limit = null, size = "default" } = {}) {
    const list = limit == null ? sets : sets.slice(0, limit);
    const extra = limit == null ? 0 : Math.max(0, sets.length - limit);
    const large = size === "large";
    return (
      <div
        className={
          large
            ? "flex h-full min-h-0 w-full flex-wrap content-stretch items-stretch gap-2.5"
            : "flex flex-wrap gap-1.5"
        }
      >
        {list.map((set, idx) => {
          const muted = isWarmOrRamp(set);
          const weight = getSetWeight(set) || "-";
          const reps = getSetReps(set) || "-";
          return (
            <div
              key={idx}
              className={
                large
                  ? `flex min-h-[4.75rem] min-w-[5.5rem] flex-1 flex-col items-center justify-center rounded-2xl border px-3 py-3 text-center ${
                      muted
                        ? "border-white/8 bg-white/[0.03] text-white/45"
                        : "border-[#c7a86a33] bg-[#c7a86a12] text-[#e6d7b4]"
                    }`
                  : `rounded-lg border px-2 py-1.5 text-center min-w-[3.4rem] ${
                      muted
                        ? "border-white/8 bg-white/[0.03] text-white/45"
                        : "border-[#c7a86a33] bg-[#c7a86a12] text-[#e6d7b4]"
                    }`
              }
            >
              <div
                className={
                  large
                    ? "text-[11px] uppercase tracking-[0.14em] opacity-60"
                    : "text-[9px] uppercase tracking-wide opacity-60"
                }
              >
                Set {idx + 1}
              </div>
              <div
                className={
                  large
                    ? "mt-1 text-lg font-semibold leading-tight"
                    : "text-[11px] font-semibold leading-tight"
                }
              >
                {weight}×{reps}
              </div>
            </div>
          );
        })}
        {extra > 0 && (
          <div className="self-center rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-white/45">
            +{extra} more
          </div>
        )}
      </div>
    );
  }

  const startActions = (
    <div className="space-y-2 rounded-2xl border border-white/10 bg-black/55 p-2 backdrop-blur-md">
      {isPausedWorkout && (
        <button
          onClick={resumePausedWorkout}
          className="w-full rounded-xl border border-[#c7a86a55] bg-transparent p-3.5 text-sm font-semibold text-[#d7c7a4] transition-all duration-150 active:scale-[0.97]"
        >
          Resume Workout
        </button>
      )}
      <button
        onClick={startWorkout}
        className="w-full rounded-xl bg-gradient-to-r from-[#c7a86a]/80 to-[#d7c7a4]/75 p-3.5 text-sm font-semibold text-black shadow-[0_0_24px_rgba(199,168,106,0.4)] transition-all duration-150 active:scale-[0.97] landscape:p-4 landscape:text-base"
      >
        {startLabel}
      </button>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Shared header */}
      <div className="mb-3 grid shrink-0 grid-cols-[auto_1fr] items-center gap-2 pt-5 landscape:mb-3 landscape:gap-3">
        <button
          onClick={() => {
            if (props.settingsSource === "preview") {
              props.setActiveTab("workout");
            } else {
              props.setActiveScreen("landing");
            }
          }}
          className="inline-flex items-center gap-2 rounded-2xl border-white/10 bg-black/60 px-4 py-2 text-base text-white backdrop-blur-md transition hover:bg-black/70 active:scale-[0.97] landscape:px-5 landscape:py-3"
        >
          <ArrowLeft size={10} />
        </button>

        <div className="relative min-w-0 w-full" ref={routineMenuRef}>
          <button
            type="button"
            onClick={() => setRoutineMenuOpen((open) => !open)}
            aria-haspopup="listbox"
            aria-expanded={routineMenuOpen}
            className="inline-flex w-full items-center justify-between gap-2 rounded-xl border border-white/15 bg-black/30 py-1.5 pl-2.5 pr-3 text-sm text-white/90 transition hover:bg-black/45 active:scale-[0.98] landscape:rounded-2xl landscape:py-3 landscape:pl-4 landscape:pr-4 landscape:text-base"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="h-7 w-[3px] shrink-0 rounded-full bg-[#c7a86a]/80 landscape:h-8" />
              <span className="min-w-0 text-left">
                <span className="mb-0.5 block text-[10px] uppercase leading-none tracking-[0.14em] text-white/40 landscape:text-[11px]">
                  Routine
                </span>
                <span className="block truncate font-semibold text-[#f0e6d0] app-fluid-title">
                  {selectedRoutineName}
                </span>
              </span>
            </span>
            <ChevronDown
              size={16}
              className={`shrink-0 text-white/60 transition-transform ${
                routineMenuOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {routineMenuOpen && (
            <div
              role="listbox"
              className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-xl border border-white/15 bg-black/95 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-md"
            >
              <div className="max-h-56 overflow-y-auto py-1">
                {routineKeys.length <= 1 ? (
                  <div className="px-3 py-3 text-xs text-white/45">
                    No other routines available
                  </div>
                ) : (
                  routineKeys.map((routineKey) => {
                    const isSelected =
                      String(routineKey) === String(selectedRoutine);
                    return (
                      <button
                        key={routineKey}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => switchRoutine(routineKey)}
                        className={`w-full px-3 py-2.5 text-left text-sm transition landscape:px-4 landscape:py-3 landscape:text-base ${
                          isSelected
                            ? "bg-[#c7a86a]/20 text-[#d7c7a4]"
                            : "text-white/85 hover:bg-white/5"
                        }`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {getRoutineName(data?.routines, routineKey)}
                          </span>
                          {isSelected && (
                            <span className="shrink-0 text-[#c7a86a]">✓</span>
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="border-t border-white/10">
                <button
                  type="button"
                  onClick={openRoutineEditor}
                  className="w-full px-3 py-2.5 text-left text-sm text-white/80 transition hover:bg-white/5 active:scale-[0.99] landscape:px-4 landscape:py-3 landscape:text-base"
                >
                  Edit routines
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Day Selector */}
      <div className="relative mb-4 shrink-0">
        <div className="rounded-2xl border border-white/10 bg-black/30 p-1 backdrop-blur-md">
          <div className="flex gap-1 overflow-x-auto no-scrollbar landscape:w-full landscape:gap-1.5 landscape:overflow-visible">
            {currentRoutine?.days?.map((day, index) => {
              const exerciseCount = day.exercises?.length || 0;
              const isSelected = index === selectedDay;
              return (
                <button
                  key={index}
                  type="button"
                  onClick={() => {
                    setSelectedDay(index);
                    setExpandedExerciseIndex(null);
                  }}
                  className={`shrink-0 rounded-xl px-3.5 py-2 text-left transition-all duration-200 active:scale-[0.98] landscape:min-w-0 landscape:flex-1 landscape:px-3 landscape:py-2.5 landscape:text-center ${
                    isSelected
                      ? "bg-[#c7a86a] text-black shadow-[0_0_18px_rgba(199,168,106,0.35)]"
                      : "text-white/75 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <div
                    className={`whitespace-nowrap text-sm leading-tight landscape:truncate ${
                      isSelected ? "font-semibold" : "font-medium"
                    }`}
                  >
                    {day.name}
                  </div>
                  <div
                    className={`mt-0.5 whitespace-nowrap text-[10px] uppercase tracking-wide ${
                      isSelected ? "text-black/55" : "text-white/35"
                    }`}
                  >
                    {exerciseCount}{" "}
                    {exerciseCount === 1 ? "exercise" : "exercises"}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
        <div className="pointer-events-none absolute inset-y-0 left-0 w-4 rounded-l-2xl bg-gradient-to-r from-black/50 to-transparent landscape:hidden" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-4 rounded-r-2xl bg-gradient-to-l from-black/50 to-transparent landscape:hidden" />
      </div>

      {currentDay && (
        <div className="mb-3 px-1 text-xs text-white/45 landscape:hidden">
          {dayMeta}
        </div>
      )}

      {/* Portrait list + Landscape two-pane */}
      <div className="landscape:flex landscape:min-h-[calc(100dvh-11rem)] landscape:flex-1 landscape:gap-5 landscape:pb-2">
        {/* Exercise list */}
        <div className="space-y-3 pb-24 landscape:flex landscape:min-h-0 landscape:w-[min(46%,440px)] landscape:shrink-0 landscape:flex-col landscape:gap-2 landscape:space-y-0 landscape:overflow-y-auto landscape:pb-0">
          {currentDay?.exercises?.map((exercise, i) => {
            const isExpanded = expandedExerciseIndex === i;
            const isActiveDetail = detailIndex === i;
            const sets = exercise.sets || [];
            const exerciseImage = resolveExerciseImage(exercise, data, {
              routineName: selectedRoutineName,
            });

            return (
              <div
                key={i}
                onClick={() =>
                  setExpandedExerciseIndex(isExpanded ? null : i)
                }
                className={`relative cursor-pointer overflow-hidden rounded-3xl border bg-black/40 backdrop-blur-md transition-all duration-200 active:scale-[0.98] landscape:flex landscape:min-h-[5.25rem] landscape:flex-1 landscape:items-center landscape:rounded-2xl ${
                  isExpanded || isActiveDetail
                    ? "border-[#c7a86a66] shadow-[0_0_28px_rgba(199,168,106,0.28)]"
                    : "border-white/10 shadow-[0_0_12px_rgba(0,0,0,0.25)]"
                }`}
              >
                <div
                  className={`absolute right-0 top-0 flex h-full items-center justify-center overflow-hidden bg-black/70 transition-all duration-300 landscape:w-[34%] ${
                    isExpanded ? "w-[44%]" : "w-[38%]"
                  }`}
                >
                  {exerciseImage ? (
                    <img
                      src={exerciseImage}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="h-full w-full bg-gradient-to-br from-[#1a1814] via-[#0d0d0d] to-black" />
                  )}
                  <div className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-black/70 via-black/25 to-transparent" />
                </div>

                <div
                  className={`relative p-4 transition-all duration-300 landscape:flex landscape:h-full landscape:w-full landscape:items-center landscape:p-4 landscape:pr-[36%] ${
                    isExpanded ? "pr-[46%]" : "pr-[40%]"
                  }`}
                >
                  <div className="flex items-start gap-2.5 landscape:w-full landscape:items-center">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#c7a86a40] text-[11px] text-[#d7c7a4]/70 landscape:mt-0 landscape:h-9 landscape:w-9 landscape:text-sm">
                      {i + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium leading-snug text-white landscape:text-base">
                        {exercise.name}
                      </div>
                      <div className="mt-1 text-[11px] text-white/40 landscape:text-xs">
                        {getExerciseSummary(exercise)}
                      </div>
                    </div>
                  </div>

                  {/* Portrait-only inline expand */}
                  <div
                    className={`overflow-hidden transition-all duration-300 landscape:hidden ${
                      isExpanded
                        ? "mt-3 max-h-[220px] opacity-100"
                        : "max-h-0 opacity-0"
                    }`}
                  >
                    {renderSetChips(sets, { limit: 4 })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Landscape detail pane */}
        <div className="hidden min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-white/10 bg-black/40 p-4 backdrop-blur-md landscape:flex landscape:p-5">
          {detailExercise ? (
            <>
              <div className="mb-3 flex shrink-0 items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#c7a86a40] text-sm text-[#d7c7a4]/80">
                  {(detailIndex ?? 0) + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-white app-fluid-title">
                    {detailExercise.name}
                  </div>
                  <div className="mt-1 text-sm text-white/45 app-fluid-body">
                    {getExerciseSummary(detailExercise)}
                  </div>
                </div>
              </div>

              <div className="mb-4 flex min-h-0 flex-[0.85] items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/50">
                {detailImage ? (
                  <img
                    src={detailImage}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-full max-h-full w-full object-contain"
                  />
                ) : (
                  <div className="text-sm uppercase tracking-[0.3em] text-white/25">
                    No Image
                  </div>
                )}
              </div>

              <div className="mb-4 flex min-h-0 flex-1 flex-col">
                {renderSetChips(detailSets, { size: "large" })}
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-white/40">
              Select a day with exercises
            </div>
          )}

          <div className="mt-auto shrink-0 pt-2">{startActions}</div>
        </div>
      </div>

      {/* Portrait fixed start bar */}
      <div className="fixed bottom-0 left-1/2 w-full max-w-md -translate-x-1/2 bg-gradient-to-t from-black via-black/95 to-transparent px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 landscape:hidden">
        {startActions}
      </div>
    </div>
  );
}