export default defineEventHandler(async event => (await requireSessionReport(event)).report)
