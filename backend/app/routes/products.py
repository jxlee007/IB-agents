"""Products router — catalog management endpoints."""
from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from backend.app.core.database import get_db
from backend.app.schemas.product import ProductCatalogRead, ProductCreate, ProductRead
from backend.app.schemas.common import StandardResponse, ok
from backend.app.services.product_service import (
    create_product, list_products, get_product, update_product,
)
from backend.app.services.auth_service import get_current_user, require_roles
from backend.app.models.user import User

router = APIRouter(prefix="/products", tags=["Products"])


@router.get("", response_model=StandardResponse[list[ProductRead | ProductCatalogRead]])
def get_products(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Retrieve catalog products (cost_price and internal notes hidden from customers)."""
    products = list_products(db)
    schema = ProductRead if current_user.role in ("admin", "staff") else ProductCatalogRead
    return ok([schema.model_validate(p) for p in products])


@router.post("", response_model=StandardResponse[ProductRead], status_code=status.HTTP_201_CREATED)
def add_product(
    payload: ProductCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin", "staff")),
):
    """Create a new catalog product (admin & staff only)."""
    return ok(ProductRead.model_validate(create_product(payload, db)), "Product created.")


@router.get("/{product_id}", response_model=StandardResponse[ProductRead | ProductCatalogRead])
def read_product(product_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Retrieve single product by ID (cost_price and internal notes hidden from customers)."""
    product = get_product(product_id, db)
    schema = ProductRead if current_user.role in ("admin", "staff") else ProductCatalogRead
    return ok(schema.model_validate(product))


@router.patch("/{product_id}", response_model=StandardResponse[ProductRead])
def patch_product(
    product_id: int,
    payload: ProductCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin", "staff")),
):
    """Update a product (admin & staff only)."""
    return ok(ProductRead.model_validate(update_product(product_id, payload, db)), "Product updated.")
