import { jobs } from "../../src/team/coaching/jobs";

/** The Workshop's jobs, each with how many moments it kept and how many were read. */
export function countedJobs(sql: SqlStorage, teamId: string) {
  return jobs(sql, teamId).map((job) => ({
    ...job,
    ...sql
      .exec<{ clips: number; seen: number }>(
        `SELECT (SELECT count(*) FROM hone_clips WHERE job=?1) clips,
        (SELECT count(*) FROM hone_clips c JOIN hone_reads r ON r.clip=c.id
          WHERE c.job=?1 AND r.observed IS NOT NULL) seen`,
        job.id,
      )
      .one(),
  }));
}
