package here.sharpen.mobile

import android.app.AlertDialog
import android.content.Context
import android.os.Build
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSegment
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import java.text.DateFormat
import java.time.Instant
import java.time.ZoneId
import java.util.Date
import java.util.function.BooleanSupplier
import java.util.function.Consumer
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

// The exercise permission covers both sports. Never request reads, routes,
// body measurements, location, or access to other apps' workouts.
internal class WorkoutHealth(private val activity: MainActivity) : DeviceBridge.WorkoutWriter {
    private val write = HealthPermission.getWritePermission(ExerciseSessionRecord::class)
    private var pending: CancellableContinuation<Boolean>? = null
    private var saving = false
    private val permissions = activity.registerForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { granted ->
        val waiting = pending
        pending = null
        waiting?.resume(write in granted)
    }

    private suspend fun ask(): Boolean = suspendCancellableCoroutine { waiting ->
        pending = waiting
        try {
            permissions.launch(setOf(write))
        } catch (failure: RuntimeException) {
            pending = null
            throw failure
        }
    }

    override fun available(): Boolean = available(activity)

    override fun confirm(
        log: DeviceMessage.Workout,
        current: BooleanSupplier,
        done: Consumer<String?>
    ): AlertDialog.Builder {
        val kind = activity.getString(if (log.kind() == "hockey") R.string.workout_ice else R.string.workout_strength)
        val seconds = log.activeSeconds()
        val start = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(log.start()))
        return AlertDialog.Builder(activity)
            .setTitle(R.string.workout_health)
            .setMessage(activity.getString(R.string.workout_summary, kind, seconds / 60, seconds % 60, start))
            .setNegativeButton(android.R.string.cancel) { _, _ -> done.accept("cancelled") }
            .setPositiveButton(R.string.workout_save) { _, _ -> save(log, current, done) }
    }

    private fun save(workout: DeviceMessage.Workout, current: BooleanSupplier, done: Consumer<String?>) {
        if (saving || !available(activity)) {
            done.accept(if (saving) "cancelled" else "unsupported")
            return
        }
        saving = true
        activity.lifecycleScope.launch {
            val result = try {
                val client = HealthConnectClient.getOrCreate(activity)
                export(
                    workout,
                    current = {
                        !activity.isFinishing && !activity.isDestroyed &&
                            activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) &&
                            withContext(plans) { current.asBoolean }
                    },
                    authorize = { write in client.permissionController.getGrantedPermissions() || ask() },
                    insert = { client.insertRecords(listOf(it)) }
                )
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (denied: SecurityException) {
                "denied"
            } catch (_: Exception) {
                // Never send provider messages or record IDs back to the web page.
                "failed"
            } finally {
                saving = false
            }
            done.accept(result)
        }
    }

    companion object {
        private val plans = PlanStore.SERIAL.asCoroutineDispatcher()

        @JvmStatic
        fun available(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < 28) return false
            return try {
                HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE
            } catch (_: RuntimeException) {
                false
            }
        }

        suspend fun export(
            workout: DeviceMessage.Workout,
            current: suspend () -> Boolean,
            authorize: suspend () -> Boolean,
            insert: suspend (ExerciseSessionRecord) -> Unit
        ): String? {
            if (!current()) return "stale"
            if (!authorize()) return "denied"
            if (!current()) return "stale"
            insert(record(workout, ZoneId.systemDefault()))
            return null
        }

        fun record(workout: DeviceMessage.Workout, zone: ZoneId): ExerciseSessionRecord {
            val start = Instant.ofEpochMilli(workout.start())
            val end = Instant.ofEpochMilli(workout.end())
            return ExerciseSessionRecord(
                startTime = start,
                startZoneOffset = zone.rules.getOffset(start),
                endTime = end,
                endZoneOffset = zone.rules.getOffset(end),
                metadata = Metadata.activelyRecorded(
                    device = Device(type = Device.TYPE_PHONE),
                    clientRecordId = "sharpen.workout.${workout.id()}",
                    clientRecordVersion = 1
                ),
                exerciseType = when (workout.kind()) {
                    "hockey" -> ExerciseSessionRecord.EXERCISE_TYPE_ICE_HOCKEY
                    "strength" -> ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING
                    else -> error("Invalid workout")
                },
                segments = workout.pauses().map {
                    ExerciseSegment(
                        startTime = Instant.ofEpochMilli(it.start()),
                        endTime = Instant.ofEpochMilli(it.end()),
                        segmentType = ExerciseSegment.EXERCISE_SEGMENT_TYPE_PAUSE
                    )
                }
            )
        }
    }
}
