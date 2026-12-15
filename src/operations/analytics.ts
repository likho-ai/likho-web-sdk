import { graphql } from '../gen/index.js';

export const AnalyticsOverviewQuery = graphql(`
  query AnalyticsOverview($since: DateTime!, $until: DateTime!, $facts: AnalyticsFacts) {
    analyticsOverview(since: $since, until: $until, facts: $facts) {
      calls
      transcribed
      failed
      minutes
      realtimeFactor
      analysed
      score
      sentiments {
        key
        count
      }
      languages {
        key
        count
      }
    }
  }
`);

export const AnalyticsTimeseriesQuery = graphql(`
  query AnalyticsTimeseries(
    $metric: AnalyticsMetric!
    $bucket: AnalyticsBucket
    $since: DateTime!
    $until: DateTime!
    $facts: AnalyticsFacts
  ) {
    analyticsTimeseries(metric: $metric, bucket: $bucket, since: $since, until: $until, facts: $facts) {
      at
      value
    }
  }
`);

export const AnalyticsBreakdownQuery = graphql(`
  query AnalyticsBreakdown(
    $by: AnalyticsDimension!
    $since: DateTime!
    $until: DateTime!
    $facts: AnalyticsFacts
    $limit: Int
  ) {
    analyticsBreakdown(by: $by, since: $since, until: $until, facts: $facts, limit: $limit) {
      key
      calls
      transcribed
      minutes
      analysed
      score
      negative
    }
  }
`);

export const AnalyticsBreakdownPageQuery = graphql(`
  query AnalyticsBreakdownPage(
    $by: AnalyticsDimension!
    $since: DateTime!
    $until: DateTime!
    $facts: AnalyticsFacts
    $sort: AnalyticsSort
    $ascending: Boolean
    $first: Int
    $offset: Int
  ) {
    analyticsBreakdownPage(
      by: $by
      since: $since
      until: $until
      facts: $facts
      sort: $sort
      ascending: $ascending
      first: $first
      offset: $offset
    ) {
      total
      rows {
        key
        calls
        transcribed
        minutes
        analysed
        score
        negative
      }
    }
  }
`);

export const AnalyticsCallsQuery = graphql(`
  query AnalyticsCalls(
    $since: DateTime!
    $until: DateTime!
    $facts: AnalyticsFacts
    $sort: AnalyticsSort
    $ascending: Boolean
    $first: Int
    $offset: Int
  ) {
    analyticsCalls(
      since: $since
      until: $until
      facts: $facts
      sort: $sort
      ascending: $ascending
      first: $first
      offset: $offset
    ) {
      total
      items {
        ...RecordingFields
        insights {
          ...InsightsFields
        }
      }
    }
  }
`);
