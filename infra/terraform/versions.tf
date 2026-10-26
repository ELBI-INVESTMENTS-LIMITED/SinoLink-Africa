terraform {
  required_version = ">= 1.6"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.60" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }

  # Remote state with locking. Create the bucket and lock table once (by hand or a bootstrap stack), then:
  #   terraform init -backend-config=backend.hcl      (see backend.hcl.example)
  backend "s3" {}
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "sinolink-africa", Environment = var.environment, ManagedBy = "terraform" }
  }
}
