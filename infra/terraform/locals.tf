data "aws_availability_zones" "available" {
  state = "available"
}

data "aws_caller_identity" "current" {}

locals {
  name       = "sinolink-${var.environment}"
  is_prod    = var.environment == "production"
  azs        = slice(data.aws_availability_zones.available.names, 0, 2)
  api_port   = 3000
  admin_port = 8080
}
