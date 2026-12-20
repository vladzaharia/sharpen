package here.sharpen.mobile

import androidx.health.connect.client.records.ExerciseSegment
import androidx.health.connect.client.records.ExerciseSessionRecord
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class WorkoutHealthTest {
    private val key = "8960cfb1-abcd-48c9-a123-0123456789ab"
    private val start = Instant.parse("2026-11-01T08:40:00Z").toEpochMilli()
    private fun workout(kind: String) = DeviceMessage.Workout(
        key, kind, start, start + 3600000, listOf(DeviceMessage.Pause(start + 60000, start + 75000))
    )

    @Test fun bothSportsKeepTheSameIntervalsAndIgnoreUnrelatedPrivateDetails() {
        val zone = ZoneId.of("America/Los_Angeles")
        for ((kind, type) in listOf(
            "hockey" to ExerciseSessionRecord.EXERCISE_TYPE_ICE_HOCKEY,
            "strength" to ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING
        )) {
            val entry = WorkoutHealth.record(workout(kind), zone)
            assertEquals(type, entry.exerciseType)
            assertEquals(start, entry.startTime.toEpochMilli())
            assertEquals(start + 3600000, entry.endTime.toEpochMilli())
            assertEquals(-7 * 3600, entry.startZoneOffset?.totalSeconds)
            assertEquals(-8 * 3600, entry.endZoneOffset?.totalSeconds)
            assertEquals("sharpen.workout.$key", entry.metadata.clientRecordId)
            assertEquals(1L, entry.metadata.clientRecordVersion)
            assertNull(entry.title)
            assertNull(entry.notes)
            val pause = entry.segments.single()
            assertEquals(ExerciseSegment.EXERCISE_SEGMENT_TYPE_PAUSE, pause.segmentType)
            assertEquals(15000, pause.endTime.toEpochMilli() - pause.startTime.toEpochMilli())
        }
    }

    @Test fun denialAndAccountChangeBothPreventWrites() = runBlocking {
        val record = workout("hockey")
        val saved = mutableListOf<String?>()
        val write: suspend (ExerciseSessionRecord) -> Unit = { saved.add(it.metadata.clientRecordId) }
        var current = true
        assertEquals("denied", WorkoutHealth.export(record, { current }, { false }, write))
        assertEquals("stale", WorkoutHealth.export(record, { current }, { current = false; true }, write))
        assertEquals("stale", WorkoutHealth.export(record, { false }, { error("No prompt") }, write))
        assertTrue(saved.isEmpty())
        repeat(2) { assertNull(WorkoutHealth.export(record, { true }, { true }, write)) }
        assertEquals(listOf("sharpen.workout.$key", "sharpen.workout.$key"), saved)
    }
}
