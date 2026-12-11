// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package v1

import (
	"net/http"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/user"
	"github.com/labstack/echo/v5"
)

// fridgeflowDataRequest is the request body for PUT /fridgeflow/:type.
type fridgeflowDataRequest struct {
	Data string `json:"data"`
}

// GetFridgeflowData returns the shared JSON blob for a given data type.
// @Summary Get shared FridgeFlow data
// @Description Returns the shared meal planner data (recipes, inventory, weekplans or constraints) for all users.
// @tags fridgeflow
// @Produce json
// @Security JWTKeyAuth
// @Param type path string true "Data type (recipes, inventory, weekplans, constraints)"
// @Success 200 {object} models.FridgeflowData "The stored data"
// @Failure 400 {object} web.HTTPError "Invalid data type"
// @Failure 500 {object} models.Message "Internal server error"
// @Router /fridgeflow/{type} [get]
func GetFridgeflowData(c *echo.Context) error {
	dataType := c.Param("type")
	if !models.IsValidFridgeflowType(dataType) {
		return echo.NewHTTPError(http.StatusBadRequest, "Invalid data type. Must be one of: recipes, inventory, weekplans, constraints")
	}

	s := db.NewSession()
	defer s.Close()

	fd, err := models.GetFridgeflowData(s, dataType)
	if err != nil {
		return err
	}

	return c.JSON(http.StatusOK, fd)
}

// PutFridgeflowData stores or replaces the shared JSON blob for a given data type.
// @Summary Store shared FridgeFlow data
// @Description Stores meal planner data (recipes, inventory, weekplans or constraints) shared across all users.
// @tags fridgeflow
// @Accept json
// @Produce json
// @Security JWTKeyAuth
// @Param type path string true "Data type (recipes, inventory, weekplans, constraints)"
// @Param data body fridgeflowDataRequest true "JSON payload"
// @Success 200 {object} models.FridgeflowData "Updated data"
// @Failure 400 {object} web.HTTPError "Invalid data type or request body"
// @Failure 500 {object} models.Message "Internal server error"
// @Router /fridgeflow/{type} [put]
func PutFridgeflowData(c *echo.Context) error {
	dataType := c.Param("type")
	if !models.IsValidFridgeflowType(dataType) {
		return echo.NewHTTPError(http.StatusBadRequest, "Invalid data type. Must be one of: recipes, inventory, weekplans, constraints")
	}

	var req fridgeflowDataRequest
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "Invalid request body").Wrap(err)
	}

	s := db.NewSession()
	defer s.Close()

	u, err := user.GetCurrentUserFromDB(s, c)
	if err != nil {
		return err
	}

	fd, err := models.UpsertFridgeflowData(s, dataType, req.Data, u.ID)
	if err != nil {
		return err
	}

	return c.JSON(http.StatusOK, fd)
}
