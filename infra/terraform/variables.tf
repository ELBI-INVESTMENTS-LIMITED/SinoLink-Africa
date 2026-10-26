variable "environment" {
  description = "staging or production"
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "region" {
  description = "AWS region. Cape Town keeps data close to East and Southern African users; confirm with the client (data residency, service availability, price)."
  type        = string
  default     = "af-south-1"
}

variable "domain_name" {
  description = "Public API host name, for example api.staging.sinolink.example"
  type        = string
}

variable "admin_domain_name" {
  description = "Admin console host name"
  type        = string
}

variable "certificate_arn" {
  description = "ACM certificate (same region) covering both host names"
  type        = string
}

variable "api_image" {
  description = "Full image reference with tag or digest"
  type        = string
}

variable "admin_image" {
  type = string
}

variable "alarm_email" {
  description = "Where alarms are sent"
  type        = string
}

variable "api_desired_count" {
  type    = number
  default = 2
}

variable "api_cpu" {
  type    = number
  default = 512
}

variable "api_memory" {
  type    = number
  default = 1024
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_allocated_storage_gb" {
  type    = number
  default = 50
}

variable "cache_node_type" {
  type    = string
  default = "cache.t4g.small"
}

variable "trust_proxy_hops" {
  description = "Proxies in front of the API (the load balancer is one). Needed for correct client IPs and rate limits."
  type        = number
  default     = 1
}
