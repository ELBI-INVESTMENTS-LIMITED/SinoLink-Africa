output "alb_dns_name" {
  description = "Point the API and admin DNS names (CNAME or alias) at this."
  value       = aws_lb.main.dns_name
}

output "cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "migrate_task_definition" {
  description = "Run this one-off task before each deploy"
  value       = aws_ecs_task_definition.migrate.family
}

output "private_subnet_ids" {
  description = "Needed to run the migrate task"
  value       = aws_subnet.private[*].id
}

output "app_security_group_id" {
  value = aws_security_group.app.id
}

output "bucket_name" {
  value = aws_s3_bucket.private.bucket
}

output "alarm_topic_arn" {
  value = aws_sns_topic.alarms.arn
}
